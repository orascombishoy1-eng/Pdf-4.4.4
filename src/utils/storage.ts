import { CropTemplate, PersistedProject, ProjectMeta, ShortcutConfig } from '../types/crop';
import { isLegacyKitKatEnvironment } from './kitkatCompat';

const DB_NAME = 'pdfCropStudioDB';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_PDF_BYTES = 'pdfBytes';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'meta.id' });
      }
      if (!db.objectStoreNames.contains(STORE_PDF_BYTES)) {
        db.createObjectStore(STORE_PDF_BYTES);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveProjectToIndexedDb(
  project: PersistedProject,
  pdfBytes?: Uint8Array
): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS], 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(project);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  const maxCachedBytes = isLegacyKitKatEnvironment()
    ? 20 * 1024 * 1024
    : 65 * 1024 * 1024;
  if (pdfBytes && pdfBytes.byteLength <= maxCachedBytes) {
    // Store original PDF bytes in IndexedDB for instant session restore
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_PDF_BYTES], 'readwrite');
        tx.objectStore(STORE_PDF_BYTES).put(pdfBytes, project.meta.id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Quota exceeded for huge PDFs: project metadata & crops still stay safely saved!
    }
  }
  try {
    localStorage.setItem('pdfCropStudio_lastProjectId', project.meta.id);
  } catch {
    // ignore storage errors
  }
}

export async function loadProjectFromIndexedDb(
  projectId: string
): Promise<{ project: PersistedProject; pdfBytes: Uint8Array | null } | null> {
  const db = await openDatabase();
  const project = await new Promise<PersistedProject | null>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS], 'readonly');
    const req = tx.objectStore(STORE_PROJECTS).get(projectId);
    req.onsuccess = () => resolve((req.result as PersistedProject) ?? null);
    req.onerror = () => reject(req.error);
  });
  if (!project) return null;

  const pdfBytes = await new Promise<Uint8Array | null>((resolve) => {
    const tx = db.transaction([STORE_PDF_BYTES], 'readonly');
    const req = tx.objectStore(STORE_PDF_BYTES).get(projectId);
    req.onsuccess = () => resolve((req.result as Uint8Array) ?? null);
    req.onerror = () => resolve(null);
  });

  return { project, pdfBytes };
}

export async function listSavedProjects(): Promise<ProjectMeta[]> {
  try {
    const db = await openDatabase();
    return await new Promise<ProjectMeta[]>((resolve, reject) => {
      const tx = db.transaction([STORE_PROJECTS], 'readonly');
      const store = tx.objectStore(STORE_PROJECTS) as IDBObjectStore & {
        getAll?: () => IDBRequest;
      };
      if (typeof store.getAll === 'function') {
        const req = store.getAll();
        req.onsuccess = () => {
          const list = ((req.result as PersistedProject[]) || [])
            .map((p) => p.meta)
            .sort((a, b) => b.updatedAt - a.updatedAt);
          resolve(list);
        };
        req.onerror = () => reject(req.error);
        return;
      }

      // Android 4.4.2 KitKat (Chrome 30) fallback: IDBObjectStore.getAll() was added in Chrome 48
      const items: ProjectMeta[] = [];
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          const val = cursor.value as PersistedProject;
          if (val && val.meta) {
            items.push(val.meta);
          }
          cursor.continue();
        } else {
          items.sort((a, b) => b.updatedAt - a.updatedAt);
          resolve(items);
        }
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    });
  } catch {
    return [];
  }
}

export async function deleteProjectFromIndexedDb(projectId: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_PDF_BYTES], 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(projectId);
    tx.objectStore(STORE_PDF_BYTES).delete(projectId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function getLastProjectId(): string | null {
  try {
    return localStorage.getItem('pdfCropStudio_lastProjectId');
  } catch {
    return null;
  }
}

export function clearLastProjectId(): void {
  try {
    localStorage.removeItem('pdfCropStudio_lastProjectId');
  } catch {
    // ignore
  }
}

export function computeFileFingerprint(name: string, size: number, pageCount: number): string {
  return `${name}::${size}::${pageCount}`;
}

export const DEFAULT_SHORTCUTS: ShortcutConfig = {
  openFile: 'Ctrl+O',
  saveProject: 'Ctrl+S',
  undo: 'Ctrl+Z',
  redo: 'Ctrl+Y',
  deleteCrop: 'Delete',
  escape: 'Escape',
  confirmCrop: 'Enter',
  zoomIn: 'Ctrl+=',
  zoomOut: 'Ctrl+-',
};

export function loadShortcuts(): ShortcutConfig {
  try {
    const raw = localStorage.getItem('pdfCropStudio_shortcuts');
    if (raw) return { ...DEFAULT_SHORTCUTS, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return DEFAULT_SHORTCUTS;
}

export function saveShortcuts(shortcuts: ShortcutConfig): void {
  try {
    localStorage.setItem('pdfCropStudio_shortcuts', JSON.stringify(shortcuts));
  } catch {
    // ignore
  }
}

export function loadTemplates(): CropTemplate[] {
  try {
    const raw = localStorage.getItem('pdfCropStudio_templates');
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return [];
}

export function saveTemplates(templates: CropTemplate[]): void {
  try {
    localStorage.setItem('pdfCropStudio_templates', JSON.stringify(templates));
  } catch {
    // ignore
  }
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  const chunkSize = 0x2000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const end = Math.min(i + chunkSize, bytes.length);
    let chunk = '';
    for (let j = i; j < end; j++) {
      chunk += String.fromCharCode(bytes[j]);
    }
    parts.push(chunk);
  }
  return btoa(parts.join(''));
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}
