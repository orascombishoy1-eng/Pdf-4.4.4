import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf';
import { CropRegion, ExportFormat, PageRotation, PdfRect } from '../types/crop';
import { computeOutputPixelSize, detectContentRectFromRgba } from './cropMath';
import { traceVerticesOnCanvas } from './editPoints';
import { encodeRgbaToTiff, injectPngDpi } from './tiffEncoder';
import {
  computeSafeCanvasBudget,
  computeSafeViewportDimensions,
  getSafeViewportRenderDpr,
  isLegacyKitKatEnvironment,
} from './kitkatCompat';

// Classic non-module PDF.js legacy worker copied to root (./pdf.worker.min.js)
// so Android 4.4.2 KitKat & Android 8.0 WebViews execute it reliably without ES module worker support.
pdfjsLib.GlobalWorkerOptions.workerSrc = './pdf.worker.min.js';

export type PdfDocumentProxy = pdfjsLib.PDFDocumentProxy;
export type PdfPageProxy = pdfjsLib.PDFPageProxy;

export interface PageDimensions {
  widthPt: number;
  heightPt: number;
  naturalRotate: number;
}

export async function loadPdfDocument(
  data: Uint8Array,
  onProgress?: (loaded: number, total: number) => void
): Promise<PdfDocumentProxy> {
  // Always clone buffer so PDF.js worker transfer never detaches caller's Uint8Array
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const loadingTask = pdfjsLib.getDocument({
    data: copy,
    cMapPacked: true,
    enableXfa: false,
  } as any);
  if (onProgress) {
    loadingTask.onProgress = (p: { loaded: number; total: number }) => {
      onProgress(p.loaded, p.total || data.byteLength);
    };
  }
  return await loadingTask.promise;
}

export async function getPageDimensions(
  pdfDoc: PdfDocumentProxy,
  pageNumber: number
): Promise<PageDimensions> {
  const page = await pdfDoc.getPage(pageNumber);
  const vp = page.getViewport({ scale: 1 });
  return {
    widthPt: vp.width,
    heightPt: vp.height,
    naturalRotate: page.rotate || 0,
  };
}

export async function renderPageToCanvas(
  pdfDoc: PdfDocumentProxy,
  pageNumber: number,
  scale: number,
  displayRotation: PageRotation,
  canvas: HTMLCanvasElement,
  dpr = Math.min(window.devicePixelRatio || 1, 2),
  signal?: AbortSignal
): Promise<{ widthCss: number; heightCss: number; widthPt: number; heightPt: number; cancel: () => void }> {
  let activeTask: { cancel: () => void } | null = null;
  let cancelled = Boolean(signal?.aborted);

  const onAbort = () => {
    cancelled = true;
    activeTask?.cancel();
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const page = await pdfDoc.getPage(pageNumber);
  if (cancelled) {
    signal?.removeEventListener('abort', onAbort);
    throw new DOMException('Aborted', 'AbortError');
  }

  const isLegacy = isLegacyKitKatEnvironment();
  const effectiveDpr = getSafeViewportRenderDpr(dpr, scale, isLegacy);
  const unrotatedVp = page.getViewport({ scale: 1 });
  const totalRotation = ((page.rotate || 0) + displayRotation) % 360;
  const cssViewport = page.getViewport({ scale, rotation: totalRotation });
  const rawRenderVp = page.getViewport({ scale: scale * effectiveDpr, rotation: totalRotation });
  const safeVp = computeSafeViewportDimensions(rawRenderVp.width, rawRenderVp.height, isLegacy);
  const renderViewport =
    safeVp.scaleFactor < 1
      ? page.getViewport({
          scale: scale * effectiveDpr * safeVp.scaleFactor,
          rotation: totalRotation,
        })
      : rawRenderVp;

  const targetW = safeVp.width;
  const targetH = safeVp.height;

  // Keep existing bitmap smoothly scaled to target CSS bounds while offscreen render completes
  canvas.style.width = `${cssViewport.width}px`;
  canvas.style.height = `${cssViewport.height}px`;

  const offscreen = document.createElement('canvas');
  offscreen.width = targetW;
  offscreen.height = targetH;

  const offscreenCtx = offscreen.getContext('2d');
  if (!offscreenCtx) {
    signal?.removeEventListener('abort', onAbort);
    throw new Error('Canvas 2D context unavailable');
  }

  const renderTask = page.render({
    canvasContext: offscreenCtx,
    viewport: renderViewport,
    background: '#ffffff',
  });
  activeTask = renderTask;

  try {
    await renderTask.promise;
    if (!cancelled) {
      if (canvas.width !== targetW) canvas.width = targetW;
      if (canvas.height !== targetH) canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(offscreen, 0, 0);
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    offscreen.width = 0;
    offscreen.height = 0;
  }

  return {
    widthCss: cssViewport.width,
    heightCss: cssViewport.height,
    widthPt: unrotatedVp.width,
    heightPt: unrotatedVp.height,
    cancel: onAbort,
  };
}

export async function renderPageThumbnail(
  pdfDoc: PdfDocumentProxy,
  pageNumber: number,
  maxDimension = 180
): Promise<string> {
  const page = await pdfDoc.getPage(pageNumber);
  const vp1 = page.getViewport({ scale: 1 });
  const scale = Math.min(maxDimension / vp1.width, maxDimension / vp1.height, 1);
  const vp = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(vp.width));
  canvas.height = Math.max(1, Math.round(vp.height));

  const thumbCtx = canvas.getContext('2d');
  if (!thumbCtx) {
    canvas.width = 0;
    canvas.height = 0;
    return '';
  }

  await page.render({
    canvasContext: thumbCtx,
    viewport: vp,
    background: '#ffffff',
  }).promise;

  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  canvas.width = 0;
  canvas.height = 0;
  return dataUrl;
}

export async function autoDetectPageContent(
  pdfDoc: PdfDocumentProxy,
  pageNumber: number
): Promise<PdfRect | null> {
  const page = await pdfDoc.getPage(pageNumber);
  const vp1 = page.getViewport({ scale: 1 });
  const scanScale = Math.min(1.5, 900 / Math.max(vp1.width, vp1.height));
  const vp = page.getViewport({ scale: scanScale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(vp.width));
  canvas.height = Math.max(1, Math.round(vp.height));

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  await page.render({
    canvasContext: ctx,
    viewport: vp,
    background: '#ffffff',
  }).promise;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const rect = detectContentRectFromRgba(
    imgData.data,
    canvas.width,
    canvas.height,
    vp1.width,
    vp1.height,
    244,
    8
  );
  canvas.width = 0;
  canvas.height = 0;
  return rect;
}

export interface ExtractedCropResult {
  blob: Blob;
  dataUrl: string;
  thumbnailDataUrl: string;
  widthPx: number;
  heightPx: number;
  bytes: number;
  effectiveDpi: number;
}

function buildThumbnailFromCanvas(
  sourceCanvas: HTMLCanvasElement,
  maxDim = 240,
  preserveAlpha = false
): string {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const ratio = Math.min(1, maxDim / Math.max(w, h));
  const tw = Math.max(1, Math.round(w * ratio));
  const th = Math.max(1, Math.round(h * ratio));

  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = tw;
  thumbCanvas.height = th;
  const tCtx = thumbCanvas.getContext('2d');
  if (tCtx) {
    tCtx.imageSmoothingEnabled = true;
    tCtx.imageSmoothingQuality = 'high';
    if (!preserveAlpha) {
      tCtx.fillStyle = '#ffffff';
      tCtx.fillRect(0, 0, tw, th);
    }
    tCtx.drawImage(sourceCanvas, 0, 0, tw, th);
  }
  const url = preserveAlpha
    ? thumbCanvas.toDataURL('image/png')
    : thumbCanvas.toDataURL('image/jpeg', 0.82);
  thumbCanvas.width = 0;
  thumbCanvas.height = 0;
  return url;
}

function applyShapeMask(
  canvas: HTMLCanvasElement,
  crop: CropRegion,
  scale: number,
  fillExteriorWhite: boolean
) {
  const hasBezierVertices = Boolean(crop.vertices && crop.vertices.length >= 3);
  if (crop.shape === 'rect' && !hasBezierVertices) return;
  const w = canvas.width;
  const h = canvas.height;
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = w;
  maskCanvas.height = h;
  const mCtx = maskCanvas.getContext('2d');
  if (!mCtx) return;

  mCtx.fillStyle = '#000000';
  mCtx.beginPath();
  if (hasBezierVertices && crop.vertices) {
    traceVerticesOnCanvas(mCtx, crop.vertices, (pt) => ({
      x: (pt.x - crop.rect.x) * scale,
      y: (pt.y - crop.rect.y) * scale,
    }));
  } else if (crop.shape === 'circle' || crop.shape === 'ellipse') {
    mCtx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if ((crop.shape === 'polygon' || crop.shape === 'freeform') && crop.points && crop.points.length >= 3) {
    crop.points.forEach((pt, idx) => {
      const lx = (pt.x - crop.rect.x) * scale;
      const ly = (pt.y - crop.rect.y) * scale;
      if (idx === 0) mCtx.moveTo(lx, ly);
      else mCtx.lineTo(lx, ly);
    });
    mCtx.closePath();
  } else {
    mCtx.rect(0, 0, w, h);
  }
  mCtx.fill();

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(maskCanvas, 0, 0);
  if (fillExteriorWhite) {
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();

  maskCanvas.width = 0;
  maskCanvas.height = 0;
}

async function canvasToFormatBlob(
  canvas: HTMLCanvasElement,
  format: ExportFormat,
  dpi: number,
  jpegQuality: number
): Promise<Blob> {
  if (format === 'tiff') {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context unavailable');
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const tiffBytes = encodeRgbaToTiff(imgData.data, canvas.width, canvas.height, dpi);
    return new Blob([tiffBytes.buffer as ArrayBuffer], { type: 'image/tiff' });
  }

  const mime =
    format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
  const quality = format === 'png' ? undefined : jpegQuality;

  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to encode image'));
      },
      mime,
      quality
    );
  });

  if (format === 'png') {
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error || new Error('Failed to read PNG blob'));
      reader.readAsArrayBuffer(rawBlob);
    });
    const arr = new Uint8Array(buffer);
    const withDpi = injectPngDpi(arr, dpi);
    return new Blob([withDpi.buffer as ArrayBuffer], { type: 'image/png' });
  }

  return rawBlob;
}

export async function extractCropFromPdf(
  pdfDoc: PdfDocumentProxy,
  crop: CropRegion,
  overrideOptions?: {
    dpi?: number;
    format?: ExportFormat;
    jpegQuality?: number;
    transparentBackground?: boolean;
  }
): Promise<ExtractedCropResult> {
  const requestedDpi = overrideOptions?.dpi ?? crop.dpi;
  const format = overrideOptions?.format ?? crop.format;
  const jpegQuality = overrideOptions?.jpegQuality ?? crop.jpegQuality;
  const transparentBackground = overrideOptions?.transparentBackground ?? crop.transparentBackground;

  const page = await pdfDoc.getPage(crop.pageNumber);
  const rawSize = computeOutputPixelSize(crop.rect, requestedDpi);

  // Respect browser/device max canvas and RAM limits while preserving exact aspect ratio
  const budget = computeSafeCanvasBudget(
    rawSize.widthPx,
    rawSize.heightPx,
    requestedDpi,
    isLegacyKitKatEnvironment()
  );
  const effectiveDpi = budget.effectiveDpi;
  const outW = budget.widthPx;
  const outH = budget.heightPx;

  const scale = effectiveDpi / 72;
  const viewport = page.getViewport({
    scale,
    offsetX: -crop.rect.x * scale,
    offsetY: -crop.rect.y * scale,
  });

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;

  const canvasCtx = canvas.getContext('2d');
  if (!canvasCtx) {
    throw new Error('Canvas 2D context unavailable');
  }

  const useTransparentCanvas = transparentBackground && format !== 'jpeg';
  await page.render({
    canvasContext: canvasCtx,
    viewport,
    intent: 'print',
    background: useTransparentCanvas ? 'rgba(0,0,0,0)' : '#ffffff',
  }).promise;

  // Apply non-rectangular shape mask cleanly
  applyShapeMask(canvas, crop, scale, format === 'jpeg');

  const blob = await canvasToFormatBlob(canvas, format, effectiveDpi, jpegQuality);
  const hasCustomMask = crop.shape !== 'rect' || Boolean(crop.vertices && crop.vertices.length >= 3);
  const preserveThumbAlpha = useTransparentCanvas || (hasCustomMask && format !== 'jpeg');
  const thumbnailDataUrl = buildThumbnailFromCanvas(canvas, 240, preserveThumbAlpha);
  // Preview data URL for editor modal (avoid creating giant base64 strings for huge TIFFs)
  const previewDataUrl =
    format === 'tiff'
      ? canvas.toDataURL('image/png')
      : await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(String(reader.result || thumbnailDataUrl));
          reader.readAsDataURL(blob);
        });

  canvas.width = 0;
  canvas.height = 0;

  return {
    blob,
    dataUrl: previewDataUrl,
    thumbnailDataUrl,
    widthPx: outW,
    heightPx: outH,
    bytes: blob.size,
    effectiveDpi,
  };
}

/**
 * Lightweight thumbnail extractor capped to a small preview canvas so resizing or enlarging crops
 * at high DPI (300-1200 DPI) never stalls the UI thread.
 */
export async function extractCropThumbnail(
  pdfDoc: PdfDocumentProxy,
  crop: CropRegion,
  maxPreviewDim = 320
): Promise<{ thumbnailDataUrl: string; widthPx: number; heightPx: number }> {
  const page = await pdfDoc.getPage(crop.pageNumber);
  const fullPx = computeOutputPixelSize(crop.rect, crop.dpi);
  const safeW = Math.max(1, crop.rect.width);
  const safeH = Math.max(1, crop.rect.height);
  const previewScale = Math.min(4, maxPreviewDim / Math.max(safeW, safeH));
  const outW = Math.max(1, Math.round(safeW * previewScale));
  const outH = Math.max(1, Math.round(safeH * previewScale));

  const viewport = page.getViewport({
    scale: previewScale,
    offsetX: -crop.rect.x * previewScale,
    offsetY: -crop.rect.y * previewScale,
  });

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;

  const canvasCtx = canvas.getContext('2d');
  if (!canvasCtx) {
    throw new Error('Canvas 2D context unavailable');
  }

  const useTransparentCanvas = crop.transparentBackground && crop.format !== 'jpeg';
  await page.render({
    canvasContext: canvasCtx,
    viewport,
    intent: 'display',
    background: useTransparentCanvas ? 'rgba(0,0,0,0)' : '#ffffff',
  }).promise;

  applyShapeMask(canvas, crop, previewScale, crop.format === 'jpeg');
  const hasCustomMask = crop.shape !== 'rect' || Boolean(crop.vertices && crop.vertices.length >= 3);
  const preserveThumbAlpha = useTransparentCanvas || (hasCustomMask && crop.format !== 'jpeg');
  const thumbnailDataUrl = buildThumbnailFromCanvas(canvas, 240, preserveThumbAlpha);

  canvas.width = 0;
  canvas.height = 0;

  return {
    thumbnailDataUrl,
    widthPx: fullPx.widthPx,
    heightPx: fullPx.heightPx,
  };
}
