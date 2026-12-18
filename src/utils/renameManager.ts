import { CropRegion, ExportFormat } from '../types/crop';

export interface ImageSlotItem {
  imageId: string;
  originalIndex: number;
  crop: CropRegion;
}

export interface TextLineMoveResult {
  text: string;
  selectionStart: number;
  selectionEnd: number;
  moved: boolean;
}

export interface RenameMappingEntry {
  rowIndex: number;
  imageId: string;
  crop: CropRegion;
  rawNewName: string;
  normalizedBaseName: string;
  currentFileName: string;
  newFileName: string;
  extension: string;
}

export type RenameValidationIssueType =
  | 'empty_name'
  | 'count_mismatch'
  | 'invalid_chars'
  | 'duplicate_name'
  | 'no_images';

export interface RenameValidationIssue {
  type: RenameValidationIssueType;
  rowIndices: number[];
  detail?: string;
}

export interface ExtraUnmatchedName {
  rowIndex: number;
  text: string;
}

export interface RenameValidationResult {
  isValid: boolean;
  canProceedWithExtraConfirmation: boolean;
  issues: RenameValidationIssue[];
  mappings: RenameMappingEntry[];
  extraUnmatchedNames: ExtraUnmatchedName[];
  activeImageCount: number;
  nonEmptyNameCount: number;
  rowErrors: Record<number, RenameValidationIssueType[]>;
}

export interface RenameManagerDraft {
  newNamesText: string;
  slotImageIds: (string | null)[];
  removedImageIds?: string[];
  colWidths?: [number, number, number, number];
  rowHeightPx?: number;
  updatedAt: number;
}

export function getCropExtension(format: ExportFormat): string {
  return format === 'jpeg' ? 'jpg' : format;
}

/**
 * Strips a trailing image extension if the user typed it explicitly (e.g. photo1.png -> photo1),
 * so stored CropRegion.name remains clean while displayed/exported filenames preserve extension once.
 */
export function stripMatchingExtension(rawName: string, expectedExt: string): string {
  const trimmed = rawName.trim();
  const knownExts = [expectedExt, 'png', 'jpg', 'jpeg', 'webp', 'tiff'];
  const lower = trimmed.toLowerCase();
  for (const ext of knownExts) {
    const suffix = `.${ext.toLowerCase()}`;
    if (lower.endsWith(suffix) && trimmed.length > suffix.length) {
      return trimmed.slice(0, trimmed.length - suffix.length);
    }
  }
  return trimmed;
}

export function formatWithExtension(baseName: string, ext: string): string {
  const clean = stripMatchingExtension(baseName, ext);
  return `${clean}.${ext}`;
}

/**
 * Moves selected line(s) in a multi-line textarea up or down by 1 line while preserving
 * exact line breaks, spaces, and caret / multi-line selection offsets.
 */
export function moveTextareaLines(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  direction: 'up' | 'down'
): TextLineMoveResult {
  const lines = text.split('\n');
  if (lines.length <= 1) {
    return { text, selectionStart, selectionEnd, moved: false };
  }

  // Compute start character index for each line
  const lineStarts: number[] = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    lineStarts.push(offset);
    offset += lines[i].length + 1; // +1 for '\n'
  }

  const findLineIndex = (pos: number): number => {
    const clamped = Math.max(0, Math.min(pos, text.length));
    for (let i = lines.length - 1; i >= 0; i--) {
      if (clamped >= lineStarts[i]) return i;
    }
    return 0;
  };

  const startLine = findLineIndex(selectionStart);
  let endLine = findLineIndex(selectionEnd);
  // If selection ends at column 0 of a subsequent line (and has non-zero selection), exclude that trailing line
  if (selectionEnd > selectionStart && endLine > startLine && selectionEnd === lineStarts[endLine]) {
    endLine -= 1;
  }

  if (direction === 'up' && startLine === 0) {
    return { text, selectionStart, selectionEnd, moved: false };
  }
  if (direction === 'down' && endLine >= lines.length - 1) {
    return { text, selectionStart, selectionEnd, moved: false };
  }

  const startCol = selectionStart - lineStarts[startLine];
  const endLineAtEnd = findLineIndex(selectionEnd);
  const endCol = selectionEnd - lineStarts[endLineAtEnd];
  const endAtNextLineStart =
    selectionEnd > selectionStart && endLineAtEnd > endLine && selectionEnd === lineStarts[endLineAtEnd];

  const nextLines = [...lines];
  let nextStartLine = startLine;
  let nextEndLine = endLine;

  if (direction === 'up') {
    const swapTarget = nextLines[startLine - 1];
    const block = nextLines.slice(startLine, endLine + 1);
    nextLines.splice(startLine - 1, block.length + 1, ...block, swapTarget);
    nextStartLine = startLine - 1;
    nextEndLine = endLine - 1;
  } else {
    const swapTarget = nextLines[endLine + 1];
    const block = nextLines.slice(startLine, endLine + 1);
    nextLines.splice(startLine, block.length + 1, swapTarget, ...block);
    nextStartLine = startLine + 1;
    nextEndLine = endLine + 1;
  }

  const nextText = nextLines.join('\n');
  const nextLineStarts: number[] = [];
  let nextOffset = 0;
  for (let i = 0; i < nextLines.length; i++) {
    nextLineStarts.push(nextOffset);
    nextOffset += nextLines[i].length + 1;
  }

  const newSelectionStart =
    nextLineStarts[nextStartLine] + Math.min(startCol, nextLines[nextStartLine].length);

  let newSelectionEnd: number;
  if (endAtNextLineStart) {
    newSelectionEnd =
      nextEndLine + 1 < nextLineStarts.length ? nextLineStarts[nextEndLine + 1] : nextText.length;
  } else {
    newSelectionEnd =
      nextLineStarts[nextEndLine] + Math.min(endCol, nextLines[nextEndLine].length);
  }

  return {
    text: nextText,
    selectionStart: newSelectionStart,
    selectionEnd: newSelectionEnd,
    moved: true,
  };
}

/**
 * Moves a single image slot or group of selected image slots up/down within `slots`
 * while keeping empty slots / other row indices cleanly aligned and NEVER modifying name lines.
 */
export function moveImageSlotsByDirection(
  slots: (ImageSlotItem | null)[],
  selectedIndices: number[],
  direction: 'up' | 'down'
): { slots: (ImageSlotItem | null)[]; nextSelectedIndices: number[]; moved: boolean } {
  const validIndices = Array.from(
    new Set(selectedIndices.filter((i) => i >= 0 && i < slots.length && slots[i] !== null))
  ).sort((a, b) => a - b);

  if (validIndices.length === 0) {
    return { slots, nextSelectedIndices: selectedIndices, moved: false };
  }

  const next = [...slots];

  if (direction === 'up') {
    if (validIndices[0] === 0) {
      return { slots, nextSelectedIndices: validIndices, moved: false };
    }
    const selSet = new Set(validIndices);
    const nextSelected: number[] = [];
    for (let i = 0; i < next.length; i++) {
      if (selSet.has(i)) {
        const tmp = next[i - 1];
        next[i - 1] = next[i];
        next[i] = tmp;
        nextSelected.push(i - 1);
      }
    }
    return { slots: next, nextSelectedIndices: nextSelected, moved: true };
  }

  if (validIndices[validIndices.length - 1] >= next.length - 1) {
    return { slots, nextSelectedIndices: validIndices, moved: false };
  }
  const selSet = new Set(validIndices);
  const nextSelected: number[] = [];
  for (let i = next.length - 1; i >= 0; i--) {
    if (selSet.has(i)) {
      const tmp = next[i + 1];
      next[i + 1] = next[i];
      next[i] = tmp;
      nextSelected.push(i + 1);
    }
  }
  nextSelected.sort((a, b) => a - b);
  return { slots: next, nextSelectedIndices: nextSelected, moved: true };
}

/**
 * Moves one or more image slots to targetIndex via drag & drop, shifting surrounding slots
 * without ever altering the independent New Names column.
 */
export function moveImageSlotsToTarget(
  slots: (ImageSlotItem | null)[],
  draggedIndices: number[],
  targetIndex: number
): { slots: (ImageSlotItem | null)[]; nextSelectedIndices: number[]; moved: boolean } {
  if (targetIndex < 0 || targetIndex >= slots.length) {
    return { slots, nextSelectedIndices: draggedIndices, moved: false };
  }
  const validDragged = Array.from(
    new Set(draggedIndices.filter((i) => i >= 0 && i < slots.length && slots[i] !== null))
  ).sort((a, b) => a - b);

  if (validDragged.length === 0) {
    return { slots, nextSelectedIndices: [], moved: false };
  }

  // Single-item shift preserves empty slots cleanly if swapping/inserting
  if (validDragged.length === 1) {
    const from = validDragged[0];
    if (from === targetIndex) {
      return { slots, nextSelectedIndices: [from], moved: false };
    }
    const next = [...slots];
    const [item] = next.splice(from, 1);
    next.splice(targetIndex, 0, item);
    return { slots: next, nextSelectedIndices: [targetIndex], moved: true };
  }

  // Multi-row drag: extract selected items in order and insert at adjusted target index
  const dragSet = new Set(validDragged);
  const movedItems = validDragged.map((i) => slots[i]);
  const remaining = slots.filter((_, i) => !dragSet.has(i));
  const removedBeforeTarget = validDragged.filter((i) => i < targetIndex).length;
  const insertAt = Math.max(0, Math.min(remaining.length, targetIndex - removedBeforeTarget));
  const next = [...remaining];
  next.splice(insertAt, 0, ...movedItems);
  const nextSelectedIndices = movedItems.map((_, offset) => insertAt + offset);
  return { slots: next, nextSelectedIndices, moved: true };
}

const INVALID_FILENAME_CHARS_RE = /[\\/:*?"<>|\x00-\x1f]/;
const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function hasInvalidFilenameChars(baseName: string): boolean {
  const trimmed = baseName.trim();
  if (!trimmed) return false;
  if (INVALID_FILENAME_CHARS_RE.test(trimmed)) return true;
  if (trimmed === '.' || trimmed === '..' || trimmed.endsWith('.')) return true;
  if (WINDOWS_RESERVED_RE.test(trimmed)) return true;
  return false;
}

/**
 * Validates independent name lines against image slots, ensuring:
 * - No empty names for active image slots
 * - Name count matches active image count (no orphan extra non-empty names or missing names)
 * - No invalid filesystem characters
 * - No duplicate resulting filenames (case-insensitive, including preserved extension)
 */
export function validateRenameMapping(
  nameLines: string[],
  slots: (ImageSlotItem | null)[]
): RenameValidationResult {
  const rowCount = Math.max(nameLines.length, slots.length);
  const issues: RenameValidationIssue[] = [];
  const rowErrors: Record<number, RenameValidationIssueType[]> = {};
  const addRowError = (rowIdx: number, type: RenameValidationIssueType) => {
    if (!rowErrors[rowIdx]) rowErrors[rowIdx] = [];
    if (!rowErrors[rowIdx].includes(type)) rowErrors[rowIdx].push(type);
  };

  const mappings: RenameMappingEntry[] = [];
  const extraUnmatchedNames: ExtraUnmatchedName[] = [];
  let activeImageCount = 0;
  let nonEmptyNameCount = 0;
  const emptyNameRows: number[] = [];
  const invalidCharRows: number[] = [];
  const extraOrphanNameRows: number[] = [];
  const seenOutputNames = new Map<string, number[]>();

  for (let i = 0; i < rowCount; i++) {
    const rawLine = nameLines[i] ?? '';
    const trimmedRaw = rawLine.trim();
    const slot = slots[i] ?? null;

    if (trimmedRaw.length > 0) {
      nonEmptyNameCount += 1;
    }

    if (slot) {
      activeImageCount += 1;
      const ext = getCropExtension(slot.crop.format);
      const normalizedBase = stripMatchingExtension(trimmedRaw, ext);

      if (!normalizedBase) {
        emptyNameRows.push(i);
        addRowError(i, 'empty_name');
      } else {
        if (hasInvalidFilenameChars(normalizedBase)) {
          invalidCharRows.push(i);
          addRowError(i, 'invalid_chars');
        }
        const currentFileName = formatWithExtension(slot.crop.name, ext);
        const newFileName = formatWithExtension(normalizedBase, ext);
        const key = newFileName.toLowerCase();
        const existingRows = seenOutputNames.get(key) ?? [];
        existingRows.push(i);
        seenOutputNames.set(key, existingRows);

        mappings.push({
          rowIndex: i,
          imageId: slot.imageId,
          crop: slot.crop,
          rawNewName: rawLine,
          normalizedBaseName: normalizedBase,
          currentFileName,
          newFileName,
          extension: ext,
        });
      }
    } else if (trimmedRaw.length > 0) {
      // Name provided on a row with no image
      extraOrphanNameRows.push(i);
      extraUnmatchedNames.push({ rowIndex: i, text: trimmedRaw });
      addRowError(i, 'count_mismatch');
    }
  }

  if (activeImageCount === 0) {
    issues.push({ type: 'no_images', rowIndices: [] });
  }
  if (emptyNameRows.length > 0) {
    issues.push({ type: 'empty_name', rowIndices: emptyNameRows });
  }
  if (invalidCharRows.length > 0) {
    issues.push({ type: 'invalid_chars', rowIndices: invalidCharRows });
  }
  if (extraOrphanNameRows.length > 0 || nonEmptyNameCount !== activeImageCount) {
    issues.push({
      type: 'count_mismatch',
      rowIndices: Array.from(new Set([...extraOrphanNameRows, ...emptyNameRows])),
      detail: `${nonEmptyNameCount} / ${activeImageCount}`,
    });
  }

  const duplicateRows: number[] = [];
  for (const [, rows] of seenOutputNames.entries()) {
    if (rows.length > 1) {
      for (const r of rows) {
        duplicateRows.push(r);
        addRowError(r, 'duplicate_name');
      }
    }
  }
  if (duplicateRows.length > 0) {
    issues.push({ type: 'duplicate_name', rowIndices: duplicateRows });
  }

  const hasBlockingErrors =
    activeImageCount === 0 ||
    emptyNameRows.length > 0 ||
    invalidCharRows.length > 0 ||
    duplicateRows.length > 0 ||
    mappings.length !== activeImageCount;

  const canProceedWithExtraConfirmation =
    !hasBlockingErrors && extraUnmatchedNames.length > 0;

  return {
    isValid: !hasBlockingErrors && issues.length === 0,
    canProceedWithExtraConfirmation,
    issues,
    mappings,
    extraUnmatchedNames,
    activeImageCount,
    nonEmptyNameCount,
    rowErrors,
  };
}

/**
 * Safely applies mapped renames to CropRegion[] using a two-phase temporary-name pass
 * so cyclic swaps (e.g., A -> B and B -> A) never create intermediate collisions.
 * Preserves all crop metadata, coordinates, quality, format, and thumbnails.
 */
export function applyRenameMappingsSafely(
  crops: CropRegion[],
  mappings: RenameMappingEntry[],
  now = Date.now()
): { updatedCrops: CropRegion[]; backupSnapshot: CropRegion[] } {
  const backupSnapshot = crops.map((c) => ({ ...c }));
  const mapById = new Map<string, RenameMappingEntry>();
  for (const entry of mappings) {
    mapById.set(entry.imageId, entry);
  }

  // Phase 1: assign collision-free temporary tokens for every matched crop
  const tempTokenMap = new Map<string, string>();
  crops.forEach((c, idx) => {
    if (mapById.has(c.id)) {
      tempTokenMap.set(c.id, `__rename_tmp_${idx}_${c.id}__`);
    }
  });

  const phase1 = crops.map((c) => {
    const tmp = tempTokenMap.get(c.id);
    return tmp ? { ...c, name: tmp } : c;
  });

  // Phase 2: resolve final target base names atomically
  const updatedCrops = phase1.map((c) => {
    const entry = mapById.get(c.id);
    if (!entry) return c;
    return {
      ...c,
      name: entry.normalizedBaseName,
      updatedAt: now,
    };
  });

  return { updatedCrops, backupSnapshot };
}

const DRAFT_STORAGE_PREFIX = 'pdfcrop_rename_draft_v1_';

export function loadRenameDraft(projectKey: string): RenameManagerDraft | null {
  try {
    const raw = localStorage.getItem(`${DRAFT_STORAGE_PREFIX}${projectKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RenameManagerDraft;
    if (!parsed || typeof parsed.newNamesText !== 'string' || !Array.isArray(parsed.slotImageIds)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveRenameDraft(projectKey: string, draft: RenameManagerDraft): void {
  try {
    localStorage.setItem(`${DRAFT_STORAGE_PREFIX}${projectKey}`, JSON.stringify(draft));
  } catch {
    // ignore storage quota errors
  }
}

export function clearRenameDraft(projectKey: string): void {
  try {
    localStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${projectKey}`);
  } catch {
    // ignore
  }
}
