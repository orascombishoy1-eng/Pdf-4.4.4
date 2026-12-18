declare global {
  interface Window {
    AndroidNativeBridge?: {
      saveBase64File?: (base64Data: string, fileName: string, mimeType: string) => boolean;
      getAndroidSdkInt?: () => number;
      pickPdfFile?: () => boolean;
      pickProjectFile?: () => boolean;
    };
    __onNativeFilePicked?: (
      fileName: string,
      base64Data: string,
      kind: 'pdf' | 'project'
    ) => void;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
}

export async function saveBlobToDevice(blob: Blob, fileName: string): Promise<void> {
  const nativeBridge = window.AndroidNativeBridge;
  if (nativeBridge && typeof nativeBridge.saveBase64File === 'function') {
    const base64 = await blobToBase64(blob);
    const mimeType = blob.type || 'application/octet-stream';
    const ok = nativeBridge.saveBase64File(base64, fileName, mimeType);
    if (ok) {
      return;
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
