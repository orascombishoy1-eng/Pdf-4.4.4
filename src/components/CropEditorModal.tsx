import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut, RotateCcw, Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { CropRegion, CropShape, CropVertex, PdfPoint, PdfRect, ResizeHandle, UiLang } from '../types/crop';
import {
  clampRectToPage,
  computeOutputPixelSize,
  pdfRectToScreenRect,
  pdfToScreenPoint,
  scalePointsIntoRect,
  screenDeltaToPdfDelta,
  transformRectByHandle,
  translateCropRectAndPoints,
} from '../utils/cropMath';
import {
  scaleVerticesIntoRect,
  traceVerticesOnCanvas,
  verticesToSvgPath,
} from '../utils/editPoints';
import {
  extractCropFromPdf,
  getPageDimensions,
  PdfDocumentProxy,
  renderPageToCanvas,
} from '../utils/pdfEngine';
import {
  computePinchZoom,
  computeZoomScrollOffset,
  getTouchDistance,
  getTouchMidpoint,
  isDoubleTapMatch,
  TapRecord,
} from '../utils/touchGestures';
import { t } from '../utils/i18n';

interface CropEditorModalProps {
  lang: UiLang;
  pdfDoc: PdfDocumentProxy;
  crop: CropRegion;
  crops?: CropRegion[];
  onSelectCrop?: (crop: CropRegion) => void;
  onApply: (updated: {
    rect: PdfRect;
    points?: PdfPoint[];
    vertices?: CropVertex[];
    shape: CropShape;
    dpi: number;
    transparentBackground: boolean;
    thumbnailDataUrl: string;
    outputWidthPx: number;
    outputHeightPx: number;
    actualBytes: number;
  }) => void;
  onClose: () => void;
}

interface ExtractedPreviewPaneProps {
  lang: UiLang;
  cropName: string;
  widthPx: number;
  heightPx: number;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
}

const ExtractedPreviewPane: React.FC<ExtractedPreviewPaneProps> = React.memo(
  ({ lang, cropName, widthPx, heightPx, canvasRef }) => (
    <div className="flex flex-col min-h-[220px] lg:min-h-0 min-w-0 overflow-hidden">
      <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs shrink-0">
        <span className="font-semibold text-slate-700 dark:text-slate-200">
          {t(lang, 'extractedPreview')}
        </span>
        <span className="font-mono tabular-nums text-slate-500">
          {widthPx} × {heightPx} px
        </span>
      </div>
      <div className="flex-1 min-h-0 min-w-0 overflow-hidden checkerboard-bg p-3 sm:p-6 flex items-center justify-center relative [contain:layout_paint]">
        <canvas
          ref={canvasRef}
          aria-label={cropName}
          className="max-w-full max-h-full w-auto h-auto object-contain shadow border border-slate-300/60 dark:border-slate-700/60 select-none"
        />
      </div>
    </div>
  )
);

export const CropEditorModal: React.FC<CropEditorModalProps> = ({
  lang,
  pdfDoc,
  crop,
  crops = [],
  onSelectCrop,
  onApply,
  onClose,
}) => {
  const [draftRect, setDraftRect] = useState<PdfRect>(crop.rect);
  const [draftPoints, setDraftPoints] = useState<PdfPoint[] | undefined>(crop.points);
  const [draftVertices, setDraftVertices] = useState<CropVertex[] | undefined>(crop.vertices);
  const [draftShape, setDraftShape] = useState<CropShape>(crop.shape);
  const [draftDpi, setDraftDpi] = useState<number>(crop.dpi);
  const [draftTransparent, setDraftTransparent] = useState<boolean>(crop.transparentBackground);
  const [editorZoom, setEditorZoom] = useState<number>(0.85);
  const [pageSize, setPageSize] = useState<{ widthPt: number; heightPt: number }>({
    widthPt: 595,
    heightPt: 842,
  });

  const [isApplying, setIsApplying] = useState(false);
  const [sourceCanvasInfo, setSourceCanvasInfo] = useState<{ pageNumber: number; tick: number }>({
    pageNumber: 0,
    tick: 0,
  });
  const [masterCanvasInfo, setMasterCanvasInfo] = useState<{
    pageNumber: number;
    scale: number;
    transparent: boolean;
    tick: number;
  }>({
    pageNumber: 0,
    scale: 0,
    transparent: false,
    tick: 0,
  });

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const masterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const editorScrollRef = useRef<HTMLDivElement | null>(null);
  const isModalMultiTouchRef = useRef<boolean>(false);
  type ModalHandleDrag = {
    handle: ResizeHandle;
    startScreen: PdfPoint;
    initialRect: PdfRect;
    initialPoints?: PdfPoint[];
    initialVertices?: CropVertex[];
  };
  const [handleDrag, setHandleDrag] = useState<ModalHandleDrag | null>(null);
  const handleDragRef = useRef<ModalHandleDrag | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const rafDragRef = useRef<number | null>(null);
  const latestDragClientRef = useRef<PdfPoint | null>(null);
  const editorZoomRef = useRef(editorZoom);
  editorZoomRef.current = editorZoom;
  const pageSizeRef = useRef(pageSize);
  pageSizeRef.current = pageSize;
  const draftShapeRef = useRef(draftShape);
  draftShapeRef.current = draftShape;
  const draftRectRef = useRef(draftRect);
  draftRectRef.current = draftRect;
  const draftPointsRef = useRef(draftPoints);
  draftPointsRef.current = draftPoints;
  const draftVerticesRef = useRef(draftVertices);
  draftVerticesRef.current = draftVertices;
  const lastExtractedKeyRef = useRef<string>('');
  const highResKeyRef = useRef<string>('');

  // Sync editor draft state whenever user navigates to a different cropped image
  useEffect(() => {
    lastExtractedKeyRef.current = '';
    highResKeyRef.current = '';
    setDraftRect(crop.rect);
    setDraftPoints(crop.points);
    setDraftVertices(crop.vertices);
    setDraftShape(crop.shape);
    setDraftDpi(crop.dpi);
    setDraftTransparent(crop.transparentBackground);
    setHandleDrag(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crop.id]);

  // Focus modal on open and isolate Arrow/Escape keys exclusively to CropEditorModal
  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });

    const onModalKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isEditingInput) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 12 : 2;
        const screenDx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
        const screenDy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;

        const moved = translateCropRectAndPoints(
          draftRectRef.current,
          draftPointsRef.current,
          screenDx,
          screenDy,
          0,
          pageSizeRef.current.widthPt,
          pageSizeRef.current.heightPt,
          draftVerticesRef.current
        );
        draftRectRef.current = moved.rect;
        draftPointsRef.current = moved.points;
        draftVerticesRef.current = moved.vertices;
        setDraftRect(moved.rect);
        if (moved.points) {
          setDraftPoints(moved.points);
        }
        if (moved.vertices) {
          setDraftVertices(moved.vertices);
        }
      }
    };

    window.addEventListener('keydown', onModalKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onModalKeyDown, true);
    };
  }, [onClose]);

  useEffect(() => {
    let active = true;
    getPageDimensions(pdfDoc, crop.pageNumber).then((dims) => {
      if (active) setPageSize({ widthPt: dims.widthPt, heightPt: dims.heightPt });
    });
    return () => {
      active = false;
    };
  }, [pdfDoc, crop.pageNumber]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let active = true;
    const controller = new AbortController();
    renderPageToCanvas(
      pdfDoc,
      crop.pageNumber,
      editorZoom,
      0,
      canvas,
      Math.min(window.devicePixelRatio || 1, 2),
      controller.signal
    )
      .then(() => {
        if (active) {
          setSourceCanvasInfo((prev) => ({
            pageNumber: crop.pageNumber,
            tick: prev.tick + 1,
          }));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      controller.abort();
    };
  }, [pdfDoc, crop.pageNumber, editorZoom]);

  const masterUseTransparent = draftTransparent && crop.format !== 'jpeg';
  const maxPageDim = Math.max(pageSize.widthPt, pageSize.heightPt, 1);
  const desiredMasterScale = Math.max(3.5, draftDpi / 72);
  const targetMasterScale = Math.min(desiredMasterScale, 3600 / maxPageDim);

  // Offscreen print-intent high-DPI master canvas for crisp 60fps slicing with zero blur or dimming
  useEffect(() => {
    if (pageSize.widthPt <= 0 || pageSize.heightPt <= 0) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
    const offscreen = document.createElement('canvas');

    (async () => {
      try {
        const page = await pdfDoc.getPage(crop.pageNumber);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: targetMasterScale });
        offscreen.width = Math.max(1, Math.floor(viewport.width));
        offscreen.height = Math.max(1, Math.floor(viewport.height));

        const offscreenCtx = offscreen.getContext('2d');
        if (!offscreenCtx) return;

        renderTask = page.render({
          canvasContext: offscreenCtx,
          viewport,
          intent: 'print',
          background: masterUseTransparent ? 'rgba(0,0,0,0)' : '#ffffff',
        }) as unknown as { cancel: () => void; promise: Promise<void> };
        await renderTask.promise;
        if (cancelled) {
          offscreen.width = 0;
          offscreen.height = 0;
          return;
        }

        const prevCanvas = masterCanvasRef.current;
        masterCanvasRef.current = offscreen;
        if (prevCanvas && prevCanvas !== offscreen) {
          prevCanvas.width = 0;
          prevCanvas.height = 0;
        }
        setMasterCanvasInfo((prev) => ({
          pageNumber: crop.pageNumber,
          scale: targetMasterScale,
          transparent: masterUseTransparent,
          tick: prev.tick + 1,
        }));
      } catch {
        offscreen.width = 0;
        offscreen.height = 0;
      }
    })();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, crop.pageNumber, masterUseTransparent, targetMasterScale, pageSize.widthPt, pageSize.heightPt]);

  useEffect(() => {
    return () => {
      if (masterCanvasRef.current) {
        masterCanvasRef.current.width = 0;
        masterCanvasRef.current.height = 0;
        masterCanvasRef.current = null;
      }
    };
  }, []);

  const livePx = computeOutputPixelSize(draftRect, draftDpi);
  const previewScale = Math.min(1, 1600 / Math.max(livePx.widthPx, livePx.heightPx, 1));
  const previewTargetW = Math.max(1, Math.round(livePx.widthPx * previewScale));
  const previewTargetH = Math.max(1, Math.round(livePx.heightPx * previewScale));
  const currentExtractKey = JSON.stringify({
    id: crop.id,
    rect: draftRect,
    points: draftPoints,
    vertices: draftVertices,
    shape: draftShape,
    dpi: draftDpi,
    transparent: draftTransparent,
  });

  // Synchronous 60fps canvas slice from high-DPI master canvas to eliminate blur, dimming, and jitter
  useLayoutEffect(() => {
    if (highResKeyRef.current === currentExtractKey) {
      return;
    }
    const dst = previewCanvasRef.current;
    if (!dst) return;

    if (dst.width !== previewTargetW) dst.width = previewTargetW;
    if (dst.height !== previewTargetH) dst.height = previewTargetH;

    const ctx = dst.getContext('2d');
    if (!ctx) return;

    const masterSrc = masterCanvasRef.current;
    const hasReadyMaster =
      Boolean(masterSrc) &&
      masterSrc!.width > 0 &&
      masterSrc!.height > 0 &&
      masterCanvasInfo.pageNumber === crop.pageNumber &&
      pageSize.widthPt > 0 &&
      pageSize.heightPt > 0;

    const fallbackSrc = canvasRef.current;
    const hasReadyFallback =
      Boolean(fallbackSrc) &&
      fallbackSrc!.width > 0 &&
      fallbackSrc!.height > 0 &&
      sourceCanvasInfo.pageNumber === crop.pageNumber &&
      pageSize.widthPt > 0 &&
      pageSize.heightPt > 0;

    const activeSrc = hasReadyMaster ? masterSrc : hasReadyFallback ? fallbackSrc : null;

    if (!activeSrc) {
      if (crop.thumbnailDataUrl) {
        let active = true;
        const thumbImg = new Image();
        thumbImg.onload = () => {
          if (!active || highResKeyRef.current === currentExtractKey) return;
          const curDst = previewCanvasRef.current;
          if (!curDst) return;
          const c = curDst.getContext('2d');
          if (!c) return;
          c.clearRect(0, 0, curDst.width, curDst.height);
          c.imageSmoothingEnabled = true;
          c.imageSmoothingQuality = 'high';
          c.drawImage(thumbImg, 0, 0, curDst.width, curDst.height);
        };
        thumbImg.src = crop.thumbnailDataUrl;
        return () => {
          active = false;
        };
      }
      return;
    }

    const scaleX = activeSrc.width / pageSize.widthPt;
    const scaleY = activeSrc.height / pageSize.heightPt;
    const sx = Math.max(0, Math.min(activeSrc.width - 1, draftRect.x * scaleX));
    const sy = Math.max(0, Math.min(activeSrc.height - 1, draftRect.y * scaleY));
    const sw = Math.max(1, Math.min(activeSrc.width - sx, draftRect.width * scaleX));
    const sh = Math.max(1, Math.min(activeSrc.height - sy, draftRect.height * scaleY));

    ctx.clearRect(0, 0, previewTargetW, previewTargetH);
    ctx.save();

    if (draftShape !== 'rect' || (draftVertices && draftVertices.length >= 3)) {
      ctx.beginPath();
      if ((draftShape === 'polygon' || draftShape === 'freeform') && draftVertices && draftVertices.length >= 3) {
        const pxScaleX = previewTargetW / Math.max(draftRect.width, 0.001);
        const pxScaleY = previewTargetH / Math.max(draftRect.height, 0.001);
        traceVerticesOnCanvas(ctx, draftVertices, (pt) => ({
          x: (pt.x - draftRect.x) * pxScaleX,
          y: (pt.y - draftRect.y) * pxScaleY,
        }));
      } else if (draftShape === 'circle' || draftShape === 'ellipse') {
        ctx.ellipse(
          previewTargetW / 2,
          previewTargetH / 2,
          previewTargetW / 2,
          previewTargetH / 2,
          0,
          0,
          Math.PI * 2
        );
      } else if (
        (draftShape === 'polygon' || draftShape === 'freeform') &&
        draftPoints &&
        draftPoints.length >= 3
      ) {
        const pxScaleX = previewTargetW / Math.max(draftRect.width, 0.001);
        const pxScaleY = previewTargetH / Math.max(draftRect.height, 0.001);
        draftPoints.forEach((pt, idx) => {
          const lx = (pt.x - draftRect.x) * pxScaleX;
          const ly = (pt.y - draftRect.y) * pxScaleY;
          if (idx === 0) ctx.moveTo(lx, ly);
          else ctx.lineTo(lx, ly);
        });
        ctx.closePath();
      } else {
        ctx.rect(0, 0, previewTargetW, previewTargetH);
      }
      if (crop.format === 'jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, previewTargetW, previewTargetH);
      }
      ctx.clip();
    } else if (!draftTransparent || crop.format === 'jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, previewTargetW, previewTargetH);
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(activeSrc, sx, sy, sw, sh, 0, 0, previewTargetW, previewTargetH);
    ctx.restore();
  }, [
    crop.id,
    crop.pageNumber,
    crop.format,
    crop.thumbnailDataUrl,
    draftRect,
    draftPoints,
    draftVertices,
    draftShape,
    draftTransparent,
    previewTargetW,
    previewTargetH,
    pageSize.widthPt,
    pageSize.heightPt,
    sourceCanvasInfo,
    masterCanvasInfo,
    currentExtractKey,
  ]);

  // Only invoke extractCropFromPdf when requested DPI exceeds master canvas resolution (e.g., 600/1200 DPI)
  useEffect(() => {
    if (handleDrag) return;
    const masterCoversTargetDpi =
      masterCanvasInfo.pageNumber === crop.pageNumber &&
      masterCanvasInfo.transparent === masterUseTransparent &&
      masterCanvasInfo.scale >= draftDpi / 72 - 0.05;

    if (masterCoversTargetDpi) {
      lastExtractedKeyRef.current = currentExtractKey;
      return;
    }

    if (lastExtractedKeyRef.current === currentExtractKey) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await extractCropFromPdf(pdfDoc, {
          ...crop,
          rect: draftRect,
          points: draftPoints,
          vertices: draftVertices,
          shape: draftShape,
          dpi: draftDpi,
          transparentBackground: draftTransparent,
        });
        if (cancelled) return;

        const preImg = new Image();
        preImg.src = res.dataUrl;
        if (typeof preImg.decode === 'function') {
          await preImg.decode().catch(() => {});
        }
        if (cancelled) return;

        lastExtractedKeyRef.current = currentExtractKey;
        highResKeyRef.current = currentExtractKey;

        const dst = previewCanvasRef.current;
        if (dst) {
          if (dst.width !== previewTargetW) dst.width = previewTargetW;
          if (dst.height !== previewTargetH) dst.height = previewTargetH;
          const ctx = dst.getContext('2d');
          if (ctx) {
            ctx.clearRect(0, 0, previewTargetW, previewTargetH);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(preImg, 0, 0, previewTargetW, previewTargetH);
          }
        }
      } catch {
        // ignore intermediate cancel
      }
    }, 260);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    pdfDoc,
    crop,
    draftRect,
    draftPoints,
    draftVertices,
    draftShape,
    draftDpi,
    draftTransparent,
    masterUseTransparent,
    masterCanvasInfo,
    handleDrag,
    currentExtractKey,
    previewTargetW,
    previewTargetH,
  ]);

  const cssW = pageSize.widthPt * editorZoom;
  const cssH = pageSize.heightPt * editorZoom;
  const sr = pdfRectToScreenRect(draftRect, editorZoom, 0, pageSize.widthPt, pageSize.heightPt);

  const releaseModalCapture = () => {
    activePointerIdRef.current = null;
  };

  const applyDragAtClient = (drag: ModalHandleDrag, clientX: number, clientY: number) => {
    const dx = clientX - drag.startScreen.x;
    const dy = clientY - drag.startScreen.y;
    const deltaPdf = screenDeltaToPdfDelta(dx, dy, editorZoomRef.current, 0);
    const nextRect = transformRectByHandle(
      drag.initialRect,
      drag.handle,
      deltaPdf,
      pageSizeRef.current.widthPt,
      pageSizeRef.current.heightPt,
      draftShapeRef.current === 'circle'
    );
    const nextPts = drag.initialPoints
      ? scalePointsIntoRect(drag.initialPoints, drag.initialRect, nextRect)
      : undefined;
    const nextVerts = drag.initialVertices
      ? scaleVerticesIntoRect(drag.initialVertices, drag.initialRect, nextRect)
      : undefined;
    setDraftRect(nextRect);
    setDraftPoints(nextPts);
    setDraftVertices(nextVerts);
  };

  const endModalDrag = (clientX?: number, clientY?: number) => {
    if (rafDragRef.current !== null) {
      window.cancelAnimationFrame(rafDragRef.current);
      rafDragRef.current = null;
    }
    const drag = handleDragRef.current;
    if (drag && clientX !== undefined && clientY !== undefined) {
      applyDragAtClient(drag, clientX, clientY);
    }
    handleDragRef.current = null;
    latestDragClientRef.current = null;
    setHandleDrag(null);
    releaseModalCapture();
  };

  const isDraggingModalHandle = Boolean(handleDrag);
  useEffect(() => {
    if (!isDraggingModalHandle) return;

    const flush = () => {
      rafDragRef.current = null;
      const drag = handleDragRef.current;
      const pt = latestDragClientRef.current;
      if (!drag || !pt) return;
      applyDragAtClient(drag, pt.x, pt.y);
    };

    const onWinMove = (ev: PointerEvent) => {
      if (activePointerIdRef.current !== null && ev.pointerId !== activePointerIdRef.current) return;
      latestDragClientRef.current = { x: ev.clientX, y: ev.clientY };
      if (rafDragRef.current === null) {
        rafDragRef.current = window.requestAnimationFrame(flush);
      }
    };

    const onWinUp = (ev: PointerEvent) => {
      if (activePointerIdRef.current !== null && ev.pointerId !== activePointerIdRef.current) return;
      endModalDrag(ev.clientX, ev.clientY);
    };

    const onWinCancel = () => {
      endModalDrag();
    };

    window.addEventListener('pointermove', onWinMove, { passive: true });
    window.addEventListener('pointerup', onWinUp);
    window.addEventListener('pointercancel', onWinCancel);
    window.addEventListener('blur', onWinCancel);
    return () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('pointercancel', onWinCancel);
      window.removeEventListener('blur', onWinCancel);
    };
  }, [isDraggingModalHandle]);

  // Pinch-to-zoom, 2-finger pan, and double-tap zoom toggle inside CropEditorModal
  useEffect(() => {
    const container = editorScrollRef.current;
    if (!container) return;

    let lastTap: TapRecord | null = null;
    let tapStart: { x: number; y: number; time: number; moved: boolean } | null = null;
    let pinch: {
      startDist: number;
      startZoom: number;
      lastZoom: number;
      lastMidX: number;
      lastMidY: number;
    } | null = null;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1 && !isModalMultiTouchRef.current) {
        const target = e.target as HTMLElement | null;
        if (target?.closest?.('[data-handle]')) {
          tapStart = null;
          return;
        }
        tapStart = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          time: Date.now(),
          moved: false,
        };
        return;
      }
      if (e.touches.length >= 2) {
        isModalMultiTouchRef.current = true;
        tapStart = null;
        lastTap = null;
        if (handleDragRef.current) {
          endModalDrag();
        }
        if (e.cancelable) e.preventDefault();
        const p1 = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        const p2 = { x: e.touches[1].clientX, y: e.touches[1].clientY };
        const startDist = Math.max(10, getTouchDistance(p1, p2));
        const mid = getTouchMidpoint(p1, p2);
        const startZoom = editorZoomRef.current;
        pinch = {
          startDist,
          startZoom,
          lastZoom: startZoom,
          lastMidX: mid.x,
          lastMidY: mid.y,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 1 && tapStart) {
        if (Math.hypot(e.touches[0].clientX - tapStart.x, e.touches[0].clientY - tapStart.y) > 10) {
          tapStart.moved = true;
        }
        return;
      }
      if (e.touches.length >= 2 && pinch) {
        if (e.cancelable) e.preventDefault();
        const p1 = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        const p2 = { x: e.touches[1].clientX, y: e.touches[1].clientY };
        const dist = Math.max(10, getTouchDistance(p1, p2));
        const mid = getTouchMidpoint(p1, p2);

        container.scrollLeft -= mid.x - pinch.lastMidX;
        container.scrollTop -= mid.y - pinch.lastMidY;
        pinch.lastMidX = mid.x;
        pinch.lastMidY = mid.y;

        if (Math.abs(dist - pinch.startDist) > 6) {
          const nextZoom = computePinchZoom(pinch.startZoom, pinch.startDist, dist, 0.4, 4);
          if (Math.abs(nextZoom - pinch.lastZoom) >= 0.01) {
            const rect = container.getBoundingClientRect();
            container.scrollLeft = computeZoomScrollOffset(
              container.scrollLeft,
              mid.x - rect.left,
              pinch.lastZoom,
              nextZoom
            );
            container.scrollTop = computeZoomScrollOffset(
              container.scrollTop,
              mid.y - rect.top,
              pinch.lastZoom,
              nextZoom
            );
            pinch.lastZoom = nextZoom;
            setEditorZoom(nextZoom);
          }
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length > 0) return;
      const wasMulti = isModalMultiTouchRef.current;
      isModalMultiTouchRef.current = false;
      pinch = null;
      if (!wasMulti && tapStart && !tapStart.moved && Date.now() - tapStart.time < 280 && e.changedTouches.length > 0) {
        const t0 = e.changedTouches[0];
        const tap = { time: Date.now(), x: t0.clientX, y: t0.clientY };
        if (isDoubleTapMatch(lastTap, tap, 340, 32)) {
          if (e.cancelable) e.preventDefault();
          lastTap = null;
          setEditorZoom((z) => (z > 1.25 ? 0.85 : 1.6));
        } else {
          lastTap = tap;
        }
      }
      tapStart = null;
    };

    const onTouchCancel = () => {
      isModalMultiTouchRef.current = false;
      pinch = null;
      tapStart = null;
    };

    container.addEventListener('touchstart', onTouchStart, { passive: false });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEnd, { passive: false });
    container.addEventListener('touchcancel', onTouchCancel);
    return () => {
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
      container.removeEventListener('touchcancel', onTouchCancel);
    };
  }, []);

  const startDrag = (e: React.PointerEvent, handle: ResizeHandle) => {
    if (e.pointerType === 'touch' && isModalMultiTouchRef.current) return;
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    activePointerIdRef.current = e.pointerId;
    const nextDrag: ModalHandleDrag = {
      handle,
      startScreen: { x: e.clientX, y: e.clientY },
      initialRect: draftRect,
      initialPoints: draftPoints,
      initialVertices: draftVertices,
    };
    handleDragRef.current = nextDrag;
    setHandleDrag(nextDrag);
  };

  const updateNumericRect = (patch: Partial<PdfRect>) => {
    const next = clampRectToPage(
      { ...draftRect, ...patch },
      pageSize.widthPt,
      pageSize.heightPt,
      4
    );
    if (draftPoints) {
      setDraftPoints(scalePointsIntoRect(draftPoints, draftRect, next));
    }
    if (draftVertices) {
      setDraftVertices(scaleVerticesIntoRect(draftVertices, draftRect, next));
    }
    setDraftRect(next);
  };

  const handleReset = () => {
    setDraftRect(crop.rect);
    setDraftPoints(crop.points);
    setDraftVertices(crop.vertices);
    setDraftShape(crop.shape);
    setDraftDpi(crop.dpi);
    setDraftTransparent(crop.transparentBackground);
  };

  const handleConfirm = async () => {
    setIsApplying(true);
    try {
      const res = await extractCropFromPdf(pdfDoc, {
        ...crop,
        rect: draftRect,
        points: draftPoints,
        vertices: draftVertices,
        shape: draftShape,
        dpi: draftDpi,
        transparentBackground: draftTransparent,
      });
      onApply({
        rect: draftRect,
        points: draftPoints,
        vertices: draftVertices,
        shape: draftShape,
        dpi: draftDpi,
        transparentBackground: draftTransparent,
        thumbnailDataUrl: res.thumbnailDataUrl,
        outputWidthPx: res.widthPx,
        outputHeightPx: res.heightPx,
        actualBytes: res.bytes,
      });
    } finally {
      setIsApplying(false);
    }
  };

  const handles: { id: ResizeHandle; cx: number; cy: number; cursor: string; isCorner: boolean }[] = [
    { id: 'n', cx: sr.x + sr.width / 2, cy: sr.y, cursor: 'ns-resize', isCorner: false },
    { id: 'e', cx: sr.x + sr.width, cy: sr.y + sr.height / 2, cursor: 'ew-resize', isCorner: false },
    { id: 's', cx: sr.x + sr.width / 2, cy: sr.y + sr.height, cursor: 'ns-resize', isCorner: false },
    { id: 'w', cx: sr.x, cy: sr.y + sr.height / 2, cursor: 'ew-resize', isCorner: false },
    { id: 'nw', cx: sr.x, cy: sr.y, cursor: 'nwse-resize', isCorner: true },
    { id: 'ne', cx: sr.x + sr.width, cy: sr.y, cursor: 'nesw-resize', isCorner: true },
    { id: 'se', cx: sr.x + sr.width, cy: sr.y + sr.height, cursor: 'nwse-resize', isCorner: true },
    { id: 'sw', cx: sr.x, cy: sr.y + sr.height, cursor: 'nesw-resize', isCorner: true },
  ];
  const minModalDim = Math.min(sr.width, sr.height);
  const isModalCoarse =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const fullModalHit = isModalCoarse ? 28 : 22;
  const edgeModalHit = minModalDim < 48 ? Math.max(10, Math.floor(minModalDim * 0.42)) : fullModalHit;
  const cornerModalHit = minModalDim < 48 ? Math.max(12, Math.floor(minModalDim * 0.52)) : fullModalHit;

  const currentCropIndex = crops.findIndex((c) => c.id === crop.id);
  const canNavigate = crops.length > 0 && currentCropIndex >= 0 && !!onSelectCrop;
  const hasPrevCrop = canNavigate && currentCropIndex > 0;
  const hasNextCrop = canNavigate && currentCropIndex < crops.length - 1;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={t(lang, 'editorTitle')}
      className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-2 sm:p-4 outline-none"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl w-full max-w-6xl h-[94dvh] sm:h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-3 sm:px-5 py-2.5 sm:py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 sm:gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              {t(lang, 'editorTitle')} — {crop.name}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
              {t(lang, 'filterPage')} {crop.pageNumber} · {livePx.widthPx} × {livePx.heightPx} px · {draftDpi} DPI
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canNavigate && (
              <div className="flex items-center gap-1 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-1 bg-slate-50 dark:bg-slate-800/60">
                <button
                  type="button"
                  onClick={() => hasPrevCrop && onSelectCrop!(crops[currentCropIndex - 1])}
                  disabled={!hasPrevCrop}
                  aria-label={t(lang, 'prevCrop')}
                  title={t(lang, 'prevCrop')}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                >
                  <ChevronRight className="w-3.5 h-3.5 rtl:rotate-0 ltr:rotate-180" />
                  <span className="hidden sm:inline">{t(lang, 'prevCrop')}</span>
                </button>
                <span className="px-2 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {currentCropIndex + 1} / {crops.length}
                </span>
                <button
                  type="button"
                  onClick={() => hasNextCrop && onSelectCrop!(crops[currentCropIndex + 1])}
                  disabled={!hasNextCrop}
                  aria-label={t(lang, 'nextCrop')}
                  title={t(lang, 'nextCrop')}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                >
                  <span className="hidden sm:inline">{t(lang, 'nextCrop')}</span>
                  <ChevronLeft className="w-3.5 h-3.5 rtl:rotate-0 ltr:rotate-180" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label={t(lang, 'close')}
              className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Numeric & Shape Controls Bar */}
        <div className="px-3 sm:px-5 py-2 sm:py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex flex-wrap items-center gap-2 sm:gap-3 text-xs shrink-0 max-h-28 sm:max-h-none overflow-y-auto">
          <div className="flex items-center gap-1.5">
            <label className="text-slate-500">{t(lang, 'boundsX')}</label>
            <input
              type="number"
              value={Math.round(draftRect.x)}
              onChange={(e) => updateNumericRect({ x: Number(e.target.value) })}
              className="w-16 font-mono px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <label className="text-slate-500">{t(lang, 'boundsY')}</label>
            <input
              type="number"
              value={Math.round(draftRect.y)}
              onChange={(e) => updateNumericRect({ y: Number(e.target.value) })}
              className="w-16 font-mono px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <label className="text-slate-500">{t(lang, 'boundsW')}</label>
            <input
              type="number"
              min={4}
              value={Math.round(draftRect.width)}
              onChange={(e) => updateNumericRect({ width: Math.max(4, Number(e.target.value)) })}
              className="w-16 font-mono px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <label className="text-slate-500">{t(lang, 'boundsH')}</label>
            <input
              type="number"
              min={4}
              value={Math.round(draftRect.height)}
              onChange={(e) => updateNumericRect({ height: Math.max(4, Number(e.target.value)) })}
              className="w-16 font-mono px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-700" />

          <div className="flex items-center gap-1.5">
            <label className="text-slate-500">{t(lang, 'shapeLabel')}</label>
            <select
              value={draftShape}
              onChange={(e) => setDraftShape(e.target.value as CropShape)}
              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="rect">{t(lang, 'toolRect')}</option>
              <option value="circle">{t(lang, 'toolCircle')}</option>
              <option value="ellipse">{t(lang, 'toolEllipse')}</option>
              {(draftPoints && draftPoints.length >= 3) && (
                <>
                  <option value="polygon">{t(lang, 'toolPolygon')}</option>
                  <option value="freeform">{t(lang, 'toolFreeform')}</option>
                </>
              )}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <label className="text-slate-500">{t(lang, 'dpiLabel')}</label>
            <select
              value={draftDpi}
              onChange={(e) => setDraftDpi(Number(e.target.value))}
              className="font-mono px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {[150, 300, 600, 1200].map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={draftTransparent}
              onChange={(e) => setDraftTransparent(e.target.checked)}
            />
            <span>{t(lang, 'transparentBg')}</span>
          </label>
        </div>

        {/* Split Comparison Body */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 min-h-0 overflow-y-auto lg:overflow-hidden divide-y lg:divide-y-0 lg:divide-x lg:rtl:divide-x-reverse divide-slate-200 dark:divide-slate-800">
          {/* Left: Original Page Context with Handles */}
          <div className="flex flex-col min-h-[240px] lg:min-h-0 min-w-0 overflow-hidden">
            <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs shrink-0">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {t(lang, 'originalContext')}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setEditorZoom((z) => Math.max(0.4, +(z - 0.2).toFixed(2)))}
                  aria-label={t(lang, 'zoomOut')}
                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono tabular-nums px-1.5">
                  {Math.round(editorZoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setEditorZoom((z) => Math.min(4, +(z + 0.2).toFixed(2)))}
                  aria-label={t(lang, 'zoomIn')}
                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div ref={editorScrollRef} className="flex-1 overflow-auto bg-slate-200/70 dark:bg-slate-950 p-5 flex">
              <div
                className="relative m-auto bg-white shadow border border-slate-300 dark:border-slate-700 shrink-0"
                style={{ width: `${cssW}px`, height: `${cssH}px` }}
              >
                <canvas ref={canvasRef} className="block" />
                <svg
                  ref={svgRef}
                  style={{ direction: 'ltr' }}
                  width={cssW}
                  height={cssH}
                  onPointerUp={(e) => handleDragRef.current && endModalDrag(e.clientX, e.clientY)}
                  onPointerCancel={() => endModalDrag()}
                  className="absolute inset-0 overflow-visible select-none touch-none"
                >
                  {/* Active Crop Contour */}
                  {(draftShape === 'polygon' || draftShape === 'freeform') &&
                  draftVertices &&
                  draftVertices.length >= 3 ? (
                    <path
                      tabIndex={0}
                      d={verticesToSvgPath(draftVertices, (pt) =>
                        pdfToScreenPoint(pt, editorZoom, 0, pageSize.widthPt, pageSize.heightPt)
                      )}
                      fill="rgba(37, 99, 235, 0.14)"
                      stroke="#2563eb"
                      strokeWidth={2}
                      className="outline-none"
                      style={{ cursor: 'move' }}
                      onPointerDown={(e) => {
                        e.currentTarget.focus({ preventScroll: true });
                        startDrag(e, 'move');
                      }}
                    />
                  ) : (
                    <rect
                      tabIndex={0}
                      x={sr.x}
                      y={sr.y}
                      width={sr.width}
                      height={sr.height}
                      fill="rgba(37, 99, 235, 0.14)"
                      stroke="#2563eb"
                      strokeWidth={2}
                      className="outline-none"
                      style={{ cursor: 'move' }}
                      onPointerDown={(e) => {
                        e.currentTarget.focus({ preventScroll: true });
                        startDrag(e, 'move');
                      }}
                    />
                  )}
                  {handles.map((h) => {
                    const hit = h.isCorner ? cornerModalHit : edgeModalHit;
                    return (
                      <g key={h.id} data-handle={h.id}>
                        <rect
                          x={h.cx - hit / 2}
                          y={h.cy - hit / 2}
                          width={hit}
                          height={hit}
                          fill="transparent"
                          style={{ cursor: h.cursor }}
                          onPointerDown={(e) => startDrag(e, h.id)}
                        />
                        <rect
                          x={h.cx - 5}
                          y={h.cy - 5}
                          width={10}
                          height={10}
                          rx={1.5}
                          fill="#ffffff"
                          stroke="#2563eb"
                          strokeWidth={2}
                          pointerEvents="none"
                        />
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>
          </div>

          {/* Right: Live Re-extracted Output */}
          <ExtractedPreviewPane
            lang={lang}
            cropName={crop.name}
            widthPx={livePx.widthPx}
            heightPx={livePx.heightPx}
            canvasRef={previewCanvasRef}
          />
        </div>

        {/* Footer */}
        <div className="px-3 sm:px-5 py-2.5 sm:py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 sm:gap-3 shrink-0 bg-white dark:bg-slate-900">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t(lang, 'resetEdit')}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {t(lang, 'cancel')}
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={isApplying}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{t(lang, 'applyEdit')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
