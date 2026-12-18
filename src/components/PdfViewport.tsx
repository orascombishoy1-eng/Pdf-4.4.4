import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  X,
  MousePointer,
  Hand,
  Square,
  Lasso,
  Pentagon,
  Circle,
  RectangleHorizontal,
  Ratio,
  Ruler,
  ZoomIn,
  ZoomOut,
  FileText,
  ScrollText,
  PanelLeft,
  Table2,
  PanelTopClose,
  PanelTopOpen,
  Copy,
  Grid,
  Crosshair,
  Lock,
  Unlock,
  Trash2,
  Spline,
  Plus,
  Minus,
} from 'lucide-react';
import {
  CropRegion,
  CropSettings,
  CropShape,
  CropTool,
  CropVertex,
  DevicePreviewMode,
  EditPointCornerType,
  PageRotation,
  PdfPoint,
  PdfRect,
  ResizeHandle,
  UiLang,
  ViewMode,
} from '../types/crop';
import {
  computeOutputPixelSize,
  computePointsBoundingBox,
  createFixedDimensionRect,
  normalizeDragRect,
  parseAspectRatio,
  pdfRectToScreenRect,
  pdfToScreenPoint,
  scalePointsIntoRect,
  screenDeltaToPdfDelta,
  screenToPdfPoint,
  transformRectByHandle,
} from '../utils/cropMath';
import {
  computeVerticesBoundingBox,
  cropToEditVertices,
  deleteVertex,
  dragSegmentCurve,
  findClosestSegmentHit,
  flattenVerticesToPoints,
  insertVertexOnSegment,
  isSegmentCurved,
  moveControlHandle,
  moveVertex,
  scaleVerticesIntoRect,
  setSegmentType,
  setVertexType,
  verticesToSvgPath,
} from '../utils/editPoints';
import { clampContextMenuPosition } from '../utils/contextMenu';
import {
  accumulateAutoScrollStep,
  computeAutoScrollDelta,
  computePinchPreviewTransform,
  computeScrollAwareDelta,
  detectMultiFingerSwipeDirection,
  DualTouchFingerInfo,
  evaluateDoubleTapSequence,
  GestureActivityState,
  getLongPressMaxMovePx,
  getTouchDistance,
  getTouchMidpoint,
  LONG_PRESS_SHAPE_SELECT_MS,
  resolveDualTouchGestureRoles,
  resolveSurfacePointerAction,
  shouldAllowViewportContextMenu,
  shouldTriggerLongPressShapeSelect,
  SurfaceTargetKind,
  TouchTapCandidate,
} from '../utils/touchGestures';
import { PageDimensions, PdfDocumentProxy, renderPageToCanvas } from '../utils/pdfEngine';
import { t } from '../utils/i18n';

interface PdfViewportProps {
  lang: UiLang;
  pdfDoc: PdfDocumentProxy;
  devicePreview?: DevicePreviewMode;
  pageCount: number;
  currentPage: number;
  zoom: number;
  viewMode: ViewMode;
  rotations: Record<number, PageRotation>;
  activeTool: CropTool;
  settings: CropSettings;
  crops: CropRegion[];
  selectedCropId: string | null;
  selectedCropIds: string[];
  highlightedCropId: string | null;
  proposedAutoCrop: { pageNumber: number; rect: PdfRect } | null;
  pageDimsMap?: Record<number, PageDimensions>;
  showThumbnails: boolean;
  showResults: boolean;
  toolbarsHidden: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onPageVisible: (page: number) => void;
  onPageChange?: (page: number) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onSelectCrop: (cropId: string | null) => void;
  onToggleSelectCrop: (cropId: string, multiSelect: boolean) => void;
  onSelectTool: (tool: CropTool) => void;
  onZoomChange: (zoom: number) => void;
  onFitPage: () => void;
  onFitWidth: () => void;
  onResetView: () => void;
  onToggleViewMode: () => void;
  onToggleThumbnails: () => void;
  onToggleResults: () => void;
  onToggleToolbars: () => void;
  onDuplicateSelectedCrop: () => void;
  onDeleteSelectedCrop: () => void;
  onUpdateSettings: (patch: Partial<CropSettings>) => void;
  onCreateCrop: (payload: {
    pageNumber: number;
    shape: CropShape;
    rect: PdfRect;
    points?: PdfPoint[];
    vertices?: CropVertex[];
    aspectRatioLocked?: number | null;
  }) => void;
  onUpdateCropGeometry: (
    cropId: string,
    rect: PdfRect,
    points?: PdfPoint[],
    shape?: CropShape,
    vertices?: CropVertex[]
  ) => void;
  onBatchUpdateCropsGeometry: (
    updates: Array<{
      id: string;
      rect: PdfRect;
      points?: PdfPoint[];
      vertices?: CropVertex[];
    }>
  ) => void;
  onAcceptAutoProposal: () => void;
  onDiscardAutoProposal: () => void;
  onPageDimensionsLoaded: (page: number, dims: PageDimensions) => void;
}

interface PromoteTouchShapeParams {
  pointerId: number;
  pointerType?: string;
  cropId: string | null;
  handle: ResizeHandle | null;
  editKind: 'vertex' | 'cp' | 'segment' | null;
  editVertexIndex: number | null;
  editCpWhich?: 'cpIn' | 'cpOut';
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

interface PageSurfaceProps {
  lang: UiLang;
  pdfDoc: PdfDocumentProxy;
  devicePreview: DevicePreviewMode;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  pageNumber: number;
  pageCount: number;
  initialDims?: PageDimensions;
  zoom: number;
  displayRotation: PageRotation;
  viewMode: ViewMode;
  activeTool: CropTool;
  settings: CropSettings;
  pageCrops: CropRegion[];
  selectedCropId: string | null;
  selectedCropIds: string[];
  highlightedCropId: string | null;
  editingPointsCropId: string | null;
  selectedVertexIndex: number | null;
  proposedRect: PdfRect | null;
  isMultiTouchActiveRef: React.RefObject<boolean>;
  isSimultaneousPanActiveRef: React.RefObject<boolean>;
  registerCancelDrags: (page: number, fn: (() => void) | null) => void;
  registerSyncDrag: (page: number, fn: (() => void) | null) => void;
  registerPromoteTouchShape: (
    page: number,
    fn: ((params: PromoteTouchShapeParams) => boolean) | null
  ) => void;
  onShapeInteractionChange: (info: {
    active: boolean;
    pageNumber: number;
    pointerId: number | null;
    pointerType: string | null;
    state: GestureActivityState;
  }) => void;
  onAutoScrollStateChange: (active: boolean) => void;
  onSelectCrop: (cropId: string | null) => void;
  onToggleSelectCrop: (cropId: string, multiSelect: boolean) => void;
  onSelectVertexIndex: (idx: number | null) => void;
  onCommitEditedVertices: (crop: CropRegion, nextVertices: CropVertex[]) => void;
  onCreateCrop: PdfViewportProps['onCreateCrop'];
  onUpdateCropGeometry: PdfViewportProps['onUpdateCropGeometry'];
  onBatchUpdateCropsGeometry: PdfViewportProps['onBatchUpdateCropsGeometry'];
  onAcceptAutoProposal: () => void;
  onDiscardAutoProposal: () => void;
  onPageDimensionsLoaded: (page: number, dims: PageDimensions) => void;
  registerPageRef: (page: number, el: HTMLDivElement | null) => void;
  onStartPan: (
    e: React.PointerEvent,
    onTap?: () => void,
    options?: { isSimultaneousWithShape?: boolean }
  ) => void;
}

const EMPTY_CROPS: CropRegion[] = [];

const PageSurface: React.FC<PageSurfaceProps> = React.memo(({
  lang,
  pdfDoc,
  devicePreview,
  scrollContainerRef,
  pageNumber,
  pageCount,
  initialDims,
  zoom,
  displayRotation,
  viewMode,
  activeTool,
  settings,
  pageCrops,
  selectedCropId,
  selectedCropIds,
  highlightedCropId,
  editingPointsCropId,
  selectedVertexIndex,
  proposedRect,
  isMultiTouchActiveRef,
  isSimultaneousPanActiveRef,
  registerCancelDrags,
  registerSyncDrag,
  registerPromoteTouchShape,
  onShapeInteractionChange,
  onAutoScrollStateChange,
  onSelectCrop,
  onToggleSelectCrop,
  onSelectVertexIndex,
  onCommitEditedVertices,
  onCreateCrop,
  onUpdateCropGeometry,
  onBatchUpdateCropsGeometry,
  onAcceptAutoProposal,
  onDiscardAutoProposal,
  onPageDimensionsLoaded,
  registerPageRef,
  onStartPan,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const onDimsRef = useRef(onPageDimensionsLoaded);
  onDimsRef.current = onPageDimensionsLoaded;
  const renderedDocRef = useRef<PdfDocumentProxy | null>(null);
  const renderedKeyRef = useRef<string | null>(null);
  const renderIndicatorTimerRef = useRef<number | null>(null);

  const [isNearViewport, setIsNearViewport] = useState(viewMode === 'single');
  const [isRendering, setIsRendering] = useState(false);
  const [pageSizePt, setPageSizePt] = useState<{ widthPt: number; heightPt: number }>(() =>
    initialDims
      ? { widthPt: initialDims.widthPt, heightPt: initialDims.heightPt }
      : { widthPt: 595, heightPt: 842 }
  );

  // Draft drawing states
  const [dragDraft, setDragDraft] = useState<{
    startPt: PdfPoint;
    rect: PdfRect;
    shape: CropShape;
  } | null>(null);
  const [freeformDraft, setFreeformDraft] = useState<PdfPoint[] | null>(null);
  const [polygonDraft, setPolygonDraft] = useState<PdfPoint[]>([]);
  const [hoverPdfPt, setHoverPdfPt] = useState<PdfPoint | null>(null);

  // Handle dragging existing crop (supports single resize/move or multi-crop group move)
  type HandleDragState = {
    crop: CropRegion;
    handle: ResizeHandle;
    startScreen: PdfPoint;
    startScroll: { left: number; top: number };
    previewRect: PdfRect;
    previewPoints?: PdfPoint[];
    previewVertices?: CropVertex[];
    groupPeers?: Record<
      string,
      {
        crop: CropRegion;
        previewRect: PdfRect;
        previewPoints?: PdfPoint[];
        previewVertices?: CropVertex[];
      }
    >;
    isTouch?: boolean;
    hasMovedPastThreshold?: boolean;
    pendingSelect?: boolean;
  };
  const [handleDrag, setHandleDrag] = useState<HandleDragState | null>(null);

  // PowerPoint-style Edit Points dragging state (anchor vertex, Bezier handle, or segment curve)
  type PointEditDragState = {
    crop: CropRegion;
    kind: 'vertex' | 'cp' | 'segment';
    vertexIndex: number;
    cpWhich?: 'cpIn' | 'cpOut';
    segmentT?: number;
    startVertices: CropVertex[];
    previewVertices: CropVertex[];
    previewRect: PdfRect;
    startScreen: PdfPoint;
    startScroll: { left: number; top: number };
    isTouch?: boolean;
    hasMovedPastThreshold?: boolean;
  };
  const [pointEditDrag, setPointEditDrag] = useState<PointEditDragState | null>(null);

  // Mutable refs for rAF-coalesced 60fps dragging + guaranteed window cleanup
  const handleDragRef = useRef<HandleDragState | null>(null);
  const pointEditDragRef = useRef<PointEditDragState | null>(null);
  const dragDraftRef = useRef<{ startPt: PdfPoint; rect: PdfRect; shape: CropShape } | null>(null);
  const freeformDraftRef = useRef<PdfPoint[] | null>(null);
  const pendingTouchTapRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    kind: 'clear-select' | 'polygon-point' | 'fixed-crop';
    pdfPt?: PdfPoint;
    screenPt?: PdfPoint;
  } | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const activePointerTypeRef = useRef<string | null>(null);
  const rafDragRef = useRef<number | null>(null);
  const latestDragClientRef = useRef<PdfPoint | null>(null);
  const draftStartScreenRef = useRef<PdfPoint | null>(null);
  const draftMovedPastThresholdRef = useRef<boolean>(false);
  const applyDragAtClientPointRef = useRef<((pt: PdfPoint) => void) | null>(null);
  const scrollRemainderRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const isAutoScrollingRef = useRef<boolean>(false);
  const onShapeInteractionChangeRef = useRef(onShapeInteractionChange);
  onShapeInteractionChangeRef.current = onShapeInteractionChange;
  const onAutoScrollStateChangeRef = useRef(onAutoScrollStateChange);
  onAutoScrollStateChangeRef.current = onAutoScrollStateChange;
  const devicePreviewRef = useRef<DevicePreviewMode>(devicePreview);
  devicePreviewRef.current = devicePreview;
  const pageSizePtRef = useRef(pageSizePt);
  pageSizePtRef.current = pageSizePt;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const displayRotationRef = useRef(displayRotation);
  displayRotationRef.current = displayRotation;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const pageCropsRef = useRef(pageCrops);
  pageCropsRef.current = pageCrops;
  const editingPointsCropIdRef = useRef(editingPointsCropId);
  editingPointsCropIdRef.current = editingPointsCropId;
  const onToggleSelectCropRef = useRef(onToggleSelectCrop);
  onToggleSelectCropRef.current = onToggleSelectCrop;
  const onSelectVertexIndexRef = useRef(onSelectVertexIndex);
  onSelectVertexIndexRef.current = onSelectVertexIndex;

  const selectedIdSet = useMemo(() => {
    const s = new Set(selectedCropIds);
    if (selectedCropId) s.add(selectedCropId);
    return s;
  }, [selectedCropIds, selectedCropId]);
  const selectedIdSetRef = useRef(selectedIdSet);
  selectedIdSetRef.current = selectedIdSet;

  // Lazy visibility observation in continuous mode (preloads nearby pages smoothly, frees memory on large PDFs)
  useEffect(() => {
    if (viewMode === 'single') {
      setIsNearViewport(true);
      return;
    }
    const el = wrapperRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        setIsNearViewport(entries.some((e) => e.isIntersecting));
      },
      { rootMargin: '1400px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [viewMode]);

  // Clear hover guide coordinates immediately when guides are disabled
  useEffect(() => {
    if (!settings.showGuides && hoverPdfPt !== null) {
      setHoverPdfPt(null);
    }
  }, [settings.showGuides, hoverPdfPt]);

  // Render PDF page to canvas when visible or zoom/rotation changes (deduplicated & double-buffered)
  useEffect(() => {
    if (renderedDocRef.current !== pdfDoc) {
      renderedDocRef.current = pdfDoc;
      renderedKeyRef.current = null;
    }

    if (!isNearViewport) {
      // Only free off-screen bitmaps on larger multi-page PDFs so small/medium PDFs stay instant
      if (pageCount > 15 && canvasRef.current && canvasRef.current.width > 0) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
        renderedKeyRef.current = null;
      }
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const renderKey = `${pageNumber}:${zoom}:${displayRotation}:${dpr}`;
    if (renderedKeyRef.current === renderKey && canvas.width > 0) {
      return;
    }

    const controller = new AbortController();
    if (renderIndicatorTimerRef.current) {
      window.clearTimeout(renderIndicatorTimerRef.current);
    }
    renderIndicatorTimerRef.current = window.setTimeout(() => {
      if (!controller.signal.aborted) setIsRendering(true);
    }, 250);

    renderPageToCanvas(pdfDoc, pageNumber, zoom, displayRotation, canvas, dpr, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        renderedKeyRef.current = renderKey;
        setPageSizePt((prev) =>
          prev.widthPt === res.widthPt && prev.heightPt === res.heightPt
            ? prev
            : { widthPt: res.widthPt, heightPt: res.heightPt }
        );
        onDimsRef.current(pageNumber, {
          widthPt: res.widthPt,
          heightPt: res.heightPt,
          naturalRotate: 0,
        });
        if (renderIndicatorTimerRef.current) {
          window.clearTimeout(renderIndicatorTimerRef.current);
          renderIndicatorTimerRef.current = null;
        }
        setIsRendering(false);
      })
      .catch(() => {
        if (renderIndicatorTimerRef.current) {
          window.clearTimeout(renderIndicatorTimerRef.current);
          renderIndicatorTimerRef.current = null;
        }
        if (!controller.signal.aborted) setIsRendering(false);
      });

    return () => {
      controller.abort();
      if (renderIndicatorTimerRef.current) {
        window.clearTimeout(renderIndicatorTimerRef.current);
        renderIndicatorTimerRef.current = null;
      }
    };
  }, [pdfDoc, pageNumber, pageCount, zoom, displayRotation, isNearViewport]);

  // Reset polygon draft if tool switches away or Escape pressed
  useEffect(() => {
    if (activeTool !== 'polygon') {
      setPolygonDraft([]);
    }
  }, [activeTool]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === 'Enter' && activeTool === 'polygon' && polygonDraft.length >= 3) {
        e.preventDefault();
        commitPolygon();
      } else if (e.key === 'Escape' && polygonDraft.length > 0) {
        setPolygonDraft([]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const isRotated90 = displayRotation === 90 || displayRotation === 270;
  const cssWidth = (isRotated90 ? pageSizePt.heightPt : pageSizePt.widthPt) * zoom;
  const cssHeight = (isRotated90 ? pageSizePt.widthPt : pageSizePt.heightPt) * zoom;

  const captureSvgPointer = useCallback((pointerId: number) => {
    try {
      svgRef.current?.setPointerCapture?.(pointerId);
    } catch {
      // Ignore synthetic PointerEvents without active browser capture table entries
    }
  }, []);

  const releaseActiveCapture = useCallback(() => {
    const pid = activePointerIdRef.current;
    if (pid !== null) {
      try {
        if (svgRef.current?.hasPointerCapture?.(pid)) {
          svgRef.current.releasePointerCapture(pid);
        }
      } catch {
        // Ignore capture release errors
      }
    }
    activePointerIdRef.current = null;
    activePointerTypeRef.current = null;
    draftStartScreenRef.current = null;
    draftMovedPastThresholdRef.current = false;
    scrollRemainderRef.current = { x: 0, y: 0 };
    if (isAutoScrollingRef.current) {
      isAutoScrollingRef.current = false;
      onAutoScrollStateChangeRef.current(false);
    }
    onShapeInteractionChangeRef.current({
      active: false,
      pageNumber,
      pointerId: null,
      pointerType: null,
      state: 'idle',
    });
  }, [pageNumber]);

  const cancelAllDrags = useCallback(() => {
    if (rafDragRef.current !== null) {
      window.cancelAnimationFrame(rafDragRef.current);
      rafDragRef.current = null;
    }
    latestDragClientRef.current = null;
    handleDragRef.current = null;
    pointEditDragRef.current = null;
    dragDraftRef.current = null;
    freeformDraftRef.current = null;
    pendingTouchTapRef.current = null;
    setHandleDrag(null);
    setPointEditDrag(null);
    setDragDraft(null);
    setFreeformDraft(null);
    releaseActiveCapture();
  }, [releaseActiveCapture]);

  useEffect(() => {
    registerCancelDrags(pageNumber, cancelAllDrags);
    return () => registerCancelDrags(pageNumber, null);
  }, [pageNumber, registerCancelDrags, cancelAllDrags]);

  const computeHandleDragUpdate = useCallback(
    (drag: HandleDragState, clientX: number, clientY: number): HandleDragState => {
      const container = scrollContainerRef.current;
      const { dx, dy } = computeScrollAwareDelta({
        startClientX: drag.startScreen.x,
        startClientY: drag.startScreen.y,
        currentClientX: clientX,
        currentClientY: clientY,
        startScrollLeft: drag.startScroll.left,
        startScrollTop: drag.startScroll.top,
        currentScrollLeft: container?.scrollLeft ?? drag.startScroll.left,
        currentScrollTop: container?.scrollTop ?? drag.startScroll.top,
      });
      if (drag.isTouch && !drag.hasMovedPastThreshold && Math.hypot(dx, dy) < 6) {
        return drag;
      }
      const curZoom = zoomRef.current;
      const curRot = displayRotationRef.current;
      const curSize = pageSizePtRef.current;
      const curSettings = settingsRef.current;

      const deltaPdf = screenDeltaToPdfDelta(dx, dy, curZoom, curRot);
      const nextRect = transformRectByHandle(
        drag.crop.rect,
        drag.handle,
        deltaPdf,
        curSize.widthPt,
        curSize.heightPt,
        curSettings.lockAspectRatio || drag.crop.shape === 'circle'
      );
      const nextPoints = drag.crop.points
        ? scalePointsIntoRect(drag.crop.points, drag.crop.rect, nextRect)
        : undefined;
      const nextVertices = drag.crop.vertices
        ? scaleVerticesIntoRect(drag.crop.vertices, drag.crop.rect, nextRect)
        : undefined;

      let nextPeers = drag.groupPeers;
      if (drag.groupPeers) {
        nextPeers = {};
        for (const [peerId, peer] of Object.entries(drag.groupPeers)) {
          const pRect = transformRectByHandle(
            peer.crop.rect,
            'move',
            deltaPdf,
            curSize.widthPt,
            curSize.heightPt
          );
          const pPoints = peer.crop.points
            ? scalePointsIntoRect(peer.crop.points, peer.crop.rect, pRect)
            : undefined;
          const pVertices = peer.crop.vertices
            ? scaleVerticesIntoRect(peer.crop.vertices, peer.crop.rect, pRect)
            : undefined;
          nextPeers[peerId] = {
            crop: peer.crop,
            previewRect: pRect,
            previewPoints: pPoints,
            previewVertices: pVertices,
          };
        }
      }

      return {
        ...drag,
        hasMovedPastThreshold: true,
        previewRect: nextRect,
        previewPoints: nextPoints,
        previewVertices: nextVertices,
        groupPeers: nextPeers,
      };
    },
    [scrollContainerRef]
  );

  const computePointEditDragUpdate = useCallback(
    (drag: PointEditDragState, clientX: number, clientY: number): PointEditDragState => {
      const container = scrollContainerRef.current;
      const { dx, dy } = computeScrollAwareDelta({
        startClientX: drag.startScreen.x,
        startClientY: drag.startScreen.y,
        currentClientX: clientX,
        currentClientY: clientY,
        startScrollLeft: drag.startScroll.left,
        startScrollTop: drag.startScroll.top,
        currentScrollLeft: container?.scrollLeft ?? drag.startScroll.left,
        currentScrollTop: container?.scrollTop ?? drag.startScroll.top,
      });
      if (drag.isTouch && !drag.hasMovedPastThreshold && Math.hypot(dx, dy) < 6) {
        return drag;
      }
      const curZoom = zoomRef.current;
      const curRot = displayRotationRef.current;
      const curSize = pageSizePtRef.current;
      const deltaPdf = screenDeltaToPdfDelta(dx, dy, curZoom, curRot);

      let nextVertices = drag.startVertices;
      if (drag.kind === 'vertex') {
        const orig = drag.startVertices[drag.vertexIndex];
        nextVertices = moveVertex(
          drag.startVertices,
          drag.vertexIndex,
          { x: orig.x + deltaPdf.x, y: orig.y + deltaPdf.y },
          curSize.widthPt,
          curSize.heightPt
        );
      } else if (drag.kind === 'cp' && drag.cpWhich) {
        const v = drag.startVertices[drag.vertexIndex];
        const origCp = (drag.cpWhich === 'cpIn' ? v.cpIn : v.cpOut) || { x: v.x, y: v.y };
        nextVertices = moveControlHandle(
          drag.startVertices,
          drag.vertexIndex,
          drag.cpWhich,
          { x: origCp.x + deltaPdf.x, y: origCp.y + deltaPdf.y },
          curSize.widthPt,
          curSize.heightPt
        );
      } else if (drag.kind === 'segment') {
        nextVertices = dragSegmentCurve(
          drag.startVertices,
          drag.vertexIndex,
          drag.segmentT ?? 0.5,
          deltaPdf,
          curSize.widthPt,
          curSize.heightPt
        );
      }

      const nextRect = computeVerticesBoundingBox(nextVertices);
      return {
        ...drag,
        hasMovedPastThreshold: true,
        previewVertices: nextVertices,
        previewRect: nextRect,
      };
    },
    [scrollContainerRef]
  );

  const getLocalScreenPtFromClient = useCallback((clientX: number, clientY: number): PdfPoint => {
    const curSize = pageSizePtRef.current;
    const curZoom = zoomRef.current;
    const curRot = displayRotationRef.current;
    const rot90 = curRot === 90 || curRot === 270;
    const w = (rot90 ? curSize.heightPt : curSize.widthPt) * curZoom;
    const h = (rot90 ? curSize.widthPt : curSize.heightPt) * curZoom;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: Math.min(Math.max(clientX - rect.left, 0), w),
      y: Math.min(Math.max(clientY - rect.top, 0), h),
    };
  }, []);

  const getLocalScreenPt = (e: React.PointerEvent): PdfPoint =>
    getLocalScreenPtFromClient(e.clientX, e.clientY);

  const toPdfPt = (screenPt: PdfPoint) =>
    screenToPdfPoint(screenPt, zoom, displayRotation, pageSizePt.widthPt, pageSizePt.heightPt);

  const commitPolygon = () => {
    if (polygonDraft.length < 3) return;
    const bbox = computePointsBoundingBox(polygonDraft);
    if (bbox.width >= 3 && bbox.height >= 3) {
      onCreateCrop({
        pageNumber,
        shape: 'polygon',
        rect: bbox,
        points: polygonDraft,
      });
    }
    setPolygonDraft([]);
  };

  const getActiveAspectRatio = useCallback((): number | null => {
    const curTool = activeToolRef.current;
    const curSettings = settingsRef.current;
    if (curTool === 'circle') return 1;
    if (curTool === 'aspect') {
      return parseAspectRatio(
        curSettings.aspectRatioPreset,
        curSettings.customAspectW,
        curSettings.customAspectH
      );
    }
    if (curSettings.lockAspectRatio) {
      return parseAspectRatio(
        curSettings.aspectRatioPreset,
        curSettings.customAspectW,
        curSettings.customAspectH
      );
    }
    return null;
  }, []);

  const promoteTouchShape = useCallback(
    (params: PromoteTouchShapeParams): boolean => {
      const crop = params.cropId
        ? pageCropsRef.current.find((c) => c.id === params.cropId)
        : undefined;
      if (!crop) return false;

      if (rafDragRef.current !== null) {
        window.cancelAnimationFrame(rafDragRef.current);
        rafDragRef.current = null;
      }
      handleDragRef.current = null;
      pointEditDragRef.current = null;
      dragDraftRef.current = null;
      freeformDraftRef.current = null;
      pendingTouchTapRef.current = null;
      draftStartScreenRef.current = null;
      draftMovedPastThresholdRef.current = false;
      setDragDraft(null);
      setFreeformDraft(null);

      const ptrType = params.pointerType ?? 'touch';
      const isTouch = ptrType === 'touch';

      activePointerIdRef.current = params.pointerId;
      activePointerTypeRef.current = ptrType;
      latestDragClientRef.current = { x: params.currentX, y: params.currentY };
      captureSvgPointer(params.pointerId);

      const container = scrollContainerRef.current;

      if (
        params.editKind &&
        params.editVertexIndex !== null &&
        editingPointsCropIdRef.current === crop.id
      ) {
        if (params.editKind === 'vertex' || params.editKind === 'cp') {
          onSelectVertexIndexRef.current(params.editVertexIndex);
        }
        const startVertices = cropToEditVertices(crop);
        const basePtDrag: PointEditDragState = {
          crop,
          kind: params.editKind,
          vertexIndex: params.editVertexIndex,
          cpWhich: params.editCpWhich,
          segmentT: 0.5,
          startVertices,
          previewVertices: startVertices,
          previewRect: computeVerticesBoundingBox(startVertices),
          startScreen: { x: params.startX, y: params.startY },
          startScroll: { left: container?.scrollLeft ?? 0, top: container?.scrollTop ?? 0 },
          isTouch,
          hasMovedPastThreshold: !isTouch,
        };
        const initialPtDrag =
          params.currentX !== params.startX || params.currentY !== params.startY
            ? computePointEditDragUpdate(basePtDrag, params.currentX, params.currentY)
            : basePtDrag;
        pointEditDragRef.current = initialPtDrag;
        setPointEditDrag(initialPtDrag);
        setHandleDrag(null);
        onShapeInteractionChangeRef.current({
          active: true,
          pageNumber,
          pointerId: params.pointerId,
          pointerType: ptrType,
          state: 'resizing',
        });
        return true;
      }

      const handle: ResizeHandle = params.handle ?? 'move';
      const currentSelected = selectedIdSetRef.current;
      if (!currentSelected.has(crop.id)) {
        onToggleSelectCropRef.current(crop.id, false);
      }
      let groupPeers:
        | Record<
            string,
            {
              crop: CropRegion;
              previewRect: PdfRect;
              previewPoints?: PdfPoint[];
              previewVertices?: CropVertex[];
            }
          >
        | undefined;
      if (handle === 'move' && currentSelected.has(crop.id) && currentSelected.size > 1) {
        const peersOnPage = pageCropsRef.current.filter((c) => currentSelected.has(c.id));
        if (peersOnPage.length > 1) {
          groupPeers = {};
          for (const p of peersOnPage) {
            groupPeers[p.id] = {
              crop: p,
              previewRect: p.rect,
              previewPoints: p.points,
              previewVertices: p.vertices,
            };
          }
        }
      }

      const baseDrag: HandleDragState = {
        crop,
        handle,
        startScreen: { x: params.startX, y: params.startY },
        startScroll: { left: container?.scrollLeft ?? 0, top: container?.scrollTop ?? 0 },
        previewRect: crop.rect,
        previewPoints: crop.points,
        previewVertices: crop.vertices,
        groupPeers,
        isTouch,
        hasMovedPastThreshold: !isTouch,
        pendingSelect: false,
      };
      const initialDrag =
        params.currentX !== params.startX || params.currentY !== params.startY
          ? computeHandleDragUpdate(baseDrag, params.currentX, params.currentY)
          : baseDrag;
      handleDragRef.current = initialDrag;
      setHandleDrag(initialDrag);
      setPointEditDrag(null);
      onShapeInteractionChangeRef.current({
        active: true,
        pageNumber,
        pointerId: params.pointerId,
        pointerType: ptrType,
        state: handle === 'move' ? 'dragging' : 'resizing',
      });
      return true;
    },
    [
      pageNumber,
      captureSvgPointer,
      computeHandleDragUpdate,
      computePointEditDragUpdate,
      scrollContainerRef,
    ]
  );

  useEffect(() => {
    registerPromoteTouchShape(pageNumber, promoteTouchShape);
    return () => registerPromoteTouchShape(pageNumber, null);
  }, [pageNumber, registerPromoteTouchShape, promoteTouchShape]);

  const commitActiveInteraction = useCallback(
    (clientX?: number, clientY?: number) => {
      if (rafDragRef.current !== null) {
        window.cancelAnimationFrame(rafDragRef.current);
        rafDragRef.current = null;
      }

      if (isMultiTouchActiveRef.current) {
        cancelAllDrags();
        return;
      }

      const activePointDrag = pointEditDragRef.current;
      if (activePointDrag) {
        const finalPtDrag =
          clientX !== undefined && clientY !== undefined
            ? computePointEditDragUpdate(activePointDrag, clientX, clientY)
            : activePointDrag;
        pointEditDragRef.current = null;
        latestDragClientRef.current = null;
        setPointEditDrag(null);
        releaseActiveCapture();

        if (
          finalPtDrag.hasMovedPastThreshold &&
          finalPtDrag.previewRect.width >= 3 &&
          finalPtDrag.previewRect.height >= 3
        ) {
          onCommitEditedVertices(finalPtDrag.crop, finalPtDrag.previewVertices);
        }
        return;
      }

      const activeDrag = handleDragRef.current;
      if (activeDrag) {
        const finalDrag =
          clientX !== undefined && clientY !== undefined
            ? computeHandleDragUpdate(activeDrag, clientX, clientY)
            : activeDrag;
        handleDragRef.current = null;
        latestDragClientRef.current = null;
        setHandleDrag(null);
        releaseActiveCapture();

        const moved =
          Math.abs(finalDrag.previewRect.x - finalDrag.crop.rect.x) > 0.2 ||
          Math.abs(finalDrag.previewRect.y - finalDrag.crop.rect.y) > 0.2 ||
          Math.abs(finalDrag.previewRect.width - finalDrag.crop.rect.width) > 0.2 ||
          Math.abs(finalDrag.previewRect.height - finalDrag.crop.rect.height) > 0.2;

        if (finalDrag.groupPeers && Object.keys(finalDrag.groupPeers).length > 1) {
          const updates = Object.values(finalDrag.groupPeers)
            .filter(
              (p) =>
                Math.abs(p.previewRect.x - p.crop.rect.x) > 0.2 ||
                Math.abs(p.previewRect.y - p.crop.rect.y) > 0.2
            )
            .map((p) => ({
              id: p.crop.id,
              rect: p.previewRect,
              points: p.previewPoints,
              vertices: p.previewVertices,
            }));
          if (updates.length > 0) {
            onBatchUpdateCropsGeometry(updates);
          } else if (!moved) {
            onToggleSelectCrop(finalDrag.crop.id, false);
          }
        } else if (moved) {
          if (finalDrag.pendingSelect) {
            onToggleSelectCrop(finalDrag.crop.id, false);
          }
          onUpdateCropGeometry(
            finalDrag.crop.id,
            finalDrag.previewRect,
            finalDrag.previewPoints,
            undefined,
            finalDrag.previewVertices
          );
        } else if (finalDrag.pendingSelect) {
          onToggleSelectCrop(finalDrag.crop.id, false);
        }
        return;
      }

      const activeFreeform = freeformDraftRef.current;
      if (activeFreeform) {
        freeformDraftRef.current = null;
        setFreeformDraft(null);
        releaseActiveCapture();
        if (activeFreeform.length >= 4) {
          const bbox = computePointsBoundingBox(activeFreeform);
          if (bbox.width >= 4 && bbox.height >= 4) {
            onCreateCrop({
              pageNumber,
              shape: 'freeform',
              rect: bbox,
              points: activeFreeform,
            });
          }
        }
        return;
      }

      const activeDraft = dragDraftRef.current;
      if (activeDraft) {
        let finalRect = activeDraft.rect;
        if (clientX !== undefined && clientY !== undefined) {
          const sPt = getLocalScreenPtFromClient(clientX, clientY);
          const pPt = screenToPdfPoint(
            sPt,
            zoomRef.current,
            displayRotationRef.current,
            pageSizePtRef.current.widthPt,
            pageSizePtRef.current.heightPt
          );
          if (activeToolRef.current === 'fixed') {
            finalRect = createFixedDimensionRect(
              pPt,
              settingsRef.current.fixedWidthPx,
              settingsRef.current.fixedHeightPx,
              settingsRef.current.defaultDpi,
              pageSizePtRef.current.widthPt,
              pageSizePtRef.current.heightPt
            );
          } else {
            finalRect = normalizeDragRect(
              activeDraft.startPt,
              pPt,
              pageSizePtRef.current.widthPt,
              pageSizePtRef.current.heightPt,
              getActiveAspectRatio()
            );
          }
        }
        dragDraftRef.current = null;
        latestDragClientRef.current = null;
        setDragDraft(null);
        releaseActiveCapture();
        if (finalRect.width >= 3 && finalRect.height >= 3) {
          onCreateCrop({
            pageNumber,
            shape: activeDraft.shape,
            rect: finalRect,
            aspectRatioLocked: getActiveAspectRatio(),
          });
        }
        return;
      }

      releaseActiveCapture();
    },
    [
      cancelAllDrags,
      computeHandleDragUpdate,
      computePointEditDragUpdate,
      getActiveAspectRatio,
      getLocalScreenPtFromClient,
      isMultiTouchActiveRef,
      onBatchUpdateCropsGeometry,
      onCommitEditedVertices,
      onCreateCrop,
      onToggleSelectCrop,
      onUpdateCropGeometry,
      pageNumber,
      releaseActiveCapture,
    ]
  );

  // Keep window-level listeners active during any drag/draw + edge auto-scroll in mobile/tablet mode
  const isInteracting = Boolean(handleDrag || pointEditDrag || dragDraft || freeformDraft);
  useEffect(() => {
    if (!isInteracting) {
      applyDragAtClientPointRef.current = null;
      registerSyncDrag(pageNumber, null);
      return;
    }

    let autoScrollRafId: number | null = null;
    let lastAutoScrollTime = performance.now();

    const applyDragAtClientPoint = (pt: PdfPoint) => {
      if (pointEditDragRef.current) {
        const next = computePointEditDragUpdate(pointEditDragRef.current, pt.x, pt.y);
        if (next === pointEditDragRef.current) return;
        pointEditDragRef.current = next;
        setPointEditDrag(next);
        return;
      }

      if (handleDragRef.current) {
        const next = computeHandleDragUpdate(handleDragRef.current, pt.x, pt.y);
        if (next === handleDragRef.current) return;
        handleDragRef.current = next;
        setHandleDrag(next);
        return;
      }

      if (
        !draftMovedPastThresholdRef.current &&
        draftStartScreenRef.current &&
        Math.hypot(pt.x - draftStartScreenRef.current.x, pt.y - draftStartScreenRef.current.y) >= 6
      ) {
        draftMovedPastThresholdRef.current = true;
      }

      const screenPt = getLocalScreenPtFromClient(pt.x, pt.y);
      const pdfPt = screenToPdfPoint(
        screenPt,
        zoomRef.current,
        displayRotationRef.current,
        pageSizePtRef.current.widthPt,
        pageSizePtRef.current.heightPt
      );

      if (freeformDraftRef.current) {
        const prevPts = freeformDraftRef.current;
        const last = prevPts[prevPts.length - 1];
        if (!last || Math.hypot(pdfPt.x - last.x, pdfPt.y - last.y) >= 2) {
          const nextPts = [...prevPts, pdfPt];
          freeformDraftRef.current = nextPts;
          setFreeformDraft(nextPts);
        }
        return;
      }

      if (dragDraftRef.current) {
        const prevDraft = dragDraftRef.current;
        const nextRect =
          activeToolRef.current === 'fixed'
            ? createFixedDimensionRect(
                pdfPt,
                settingsRef.current.fixedWidthPx,
                settingsRef.current.fixedHeightPx,
                settingsRef.current.defaultDpi,
                pageSizePtRef.current.widthPt,
                pageSizePtRef.current.heightPt
              )
            : normalizeDragRect(
                prevDraft.startPt,
                pdfPt,
                pageSizePtRef.current.widthPt,
                pageSizePtRef.current.heightPt,
                getActiveAspectRatio()
              );
        const nextDraft = { ...prevDraft, rect: nextRect };
        dragDraftRef.current = nextDraft;
        setDragDraft(nextDraft);
      }
    };

    applyDragAtClientPointRef.current = applyDragAtClientPoint;
    registerSyncDrag(pageNumber, () => {
      if (latestDragClientRef.current) {
        applyDragAtClientPoint(latestDragClientRef.current);
      }
    });

    const flushMove = () => {
      rafDragRef.current = null;
      if (isMultiTouchActiveRef.current) {
        cancelAllDrags();
        return;
      }
      const pt = latestDragClientRef.current;
      if (!pt) return;
      applyDragAtClientPoint(pt);
    };

    const stepAutoScroll = (now: number) => {
      autoScrollRafId = null;
      if (isMultiTouchActiveRef.current) return;
      const isMobileOrTablet =
        devicePreviewRef.current === 'mobile' || devicePreviewRef.current === 'tablet';
      const allowAutoScroll = isMobileOrTablet || activePointerTypeRef.current === 'touch';
      if (!allowAutoScroll) return;

      const dtMs = now - lastAutoScrollTime;
      lastAutoScrollTime = now;

      if (isSimultaneousPanActiveRef.current) {
        if (isAutoScrollingRef.current) {
          isAutoScrollingRef.current = false;
          onAutoScrollStateChangeRef.current(false);
        }
        autoScrollRafId = window.requestAnimationFrame(stepAutoScroll);
        return;
      }

      const container = scrollContainerRef.current;
      const pt = latestDragClientRef.current;
      const pastThreshold =
        (!handleDragRef.current || Boolean(handleDragRef.current.hasMovedPastThreshold)) &&
        (!pointEditDragRef.current || Boolean(pointEditDragRef.current.hasMovedPastThreshold)) &&
        (!dragDraftRef.current || draftMovedPastThresholdRef.current) &&
        (!freeformDraftRef.current || draftMovedPastThresholdRef.current);

      let scrolledThisFrame = false;
      if (container && pt && pastThreshold) {
        const rect = container.getBoundingClientRect();
        const maxScrollLeft = Math.max(0, container.scrollWidth - container.clientWidth);
        const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
        const { dx, dy } = computeAutoScrollDelta({
          clientX: pt.x,
          clientY: pt.y,
          containerRect: {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
          },
          scrollLeft: container.scrollLeft,
          scrollTop: container.scrollTop,
          maxScrollLeft,
          maxScrollTop,
          dtMs,
          edgeThresholdPx: 56,
          minSpeedPxPerSec: 180,
          maxSpeedPxPerSec: 620,
        });

        if (dx !== 0 || dy !== 0) {
          const acc = accumulateAutoScrollStep(
            scrollRemainderRef.current.x,
            scrollRemainderRef.current.y,
            dx,
            dy
          );
          scrollRemainderRef.current = { x: acc.nextRemainderX, y: acc.nextRemainderY };
          if (acc.applyX !== 0) {
            container.scrollLeft = Math.min(
              maxScrollLeft,
              Math.max(0, container.scrollLeft + acc.applyX)
            );
          }
          if (acc.applyY !== 0) {
            container.scrollTop = Math.min(
              maxScrollTop,
              Math.max(0, container.scrollTop + acc.applyY)
            );
          }
          applyDragAtClientPoint(pt);
          scrolledThisFrame = true;
        } else {
          scrollRemainderRef.current = { x: 0, y: 0 };
        }
      }

      if (scrolledThisFrame !== isAutoScrollingRef.current) {
        isAutoScrollingRef.current = scrolledThisFrame;
        onAutoScrollStateChangeRef.current(scrolledThisFrame);
      }

      autoScrollRafId = window.requestAnimationFrame(stepAutoScroll);
    };

    if (
      devicePreviewRef.current === 'mobile' ||
      devicePreviewRef.current === 'tablet' ||
      activePointerTypeRef.current === 'touch'
    ) {
      autoScrollRafId = window.requestAnimationFrame(stepAutoScroll);
    }

    const onWindowPointerMove = (ev: PointerEvent) => {
      if (isMultiTouchActiveRef.current) {
        cancelAllDrags();
        return;
      }
      if (activePointerIdRef.current !== null && ev.pointerId !== activePointerIdRef.current) {
        return;
      }
      latestDragClientRef.current = { x: ev.clientX, y: ev.clientY };
      if (rafDragRef.current === null) {
        rafDragRef.current = window.requestAnimationFrame(flushMove);
      }
    };

    const onWindowPointerUp = (ev: PointerEvent) => {
      if (isMultiTouchActiveRef.current) {
        cancelAllDrags();
        return;
      }
      if (activePointerIdRef.current !== null && ev.pointerId !== activePointerIdRef.current) {
        return;
      }
      commitActiveInteraction(ev.clientX, ev.clientY);
    };

    const onWindowCancel = (ev?: Event) => {
      if (
        ev &&
        'pointerId' in ev &&
        activePointerIdRef.current !== null &&
        (ev as PointerEvent).pointerId !== activePointerIdRef.current
      ) {
        return;
      }
      cancelAllDrags();
    };

    window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowCancel);
    window.addEventListener('blur', onWindowCancel);
    return () => {
      applyDragAtClientPointRef.current = null;
      registerSyncDrag(pageNumber, null);
      if (autoScrollRafId !== null) {
        window.cancelAnimationFrame(autoScrollRafId);
      }
      if (isAutoScrollingRef.current) {
        isAutoScrollingRef.current = false;
        onAutoScrollStateChangeRef.current(false);
      }
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowCancel);
      window.removeEventListener('blur', onWindowCancel);
    };
  }, [
    isInteracting,
    pageNumber,
    cancelAllDrags,
    commitActiveInteraction,
    computeHandleDragUpdate,
    computePointEditDragUpdate,
    getActiveAspectRatio,
    getLocalScreenPtFromClient,
    isMultiTouchActiveRef,
    isSimultaneousPanActiveRef,
    registerSyncDrag,
    scrollContainerRef,
  ]);

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch' && isMultiTouchActiveRef.current) return;
    if (e.button === 1) {
      onStartPan(e);
      return;
    }
    if (e.button !== 0) return;

    const emptyAction = resolveSurfacePointerAction({
      devicePreview: devicePreviewRef.current,
      activeTool,
      targetKind: 'empty',
      pointerType: e.pointerType,
    });

    if (emptyAction === 'pan') {
      e.preventDefault();
      onStartPan(e);
      return;
    }

    if (emptyAction === 'pan-or-tap-clear') {
      e.preventDefault();
      onStartPan(e, () => {
        if (!(e.ctrlKey || e.metaKey)) {
          onSelectCrop(null);
        }
      });
      return;
    }

    const screenPt = getLocalScreenPt(e);
    const pdfPt = toPdfPt(screenPt);

    if (emptyAction === 'clear-select') {
      if (e.pointerType === 'touch') {
        if (!(e.ctrlKey || e.metaKey)) {
          pendingTouchTapRef.current = {
            pointerId: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            kind: 'clear-select',
          };
        }
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) {
        onSelectCrop(null);
      }
      return;
    }

    if (activeTool === 'polygon') {
      if (e.pointerType === 'touch') {
        pendingTouchTapRef.current = {
          pointerId: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          kind: 'polygon-point',
          pdfPt,
          screenPt,
        };
        return;
      }
      if (polygonDraft.length >= 3) {
        const firstScreen = pdfToScreenPoint(
          polygonDraft[0],
          zoom,
          displayRotation,
          pageSizePt.widthPt,
          pageSizePt.heightPt
        );
        const dist = Math.hypot(screenPt.x - firstScreen.x, screenPt.y - firstScreen.y);
        if (dist <= 12) {
          commitPolygon();
          return;
        }
      }
      setPolygonDraft((prev) => [...prev, pdfPt]);
      return;
    }

    e.preventDefault();
    activePointerIdRef.current = e.pointerId;
    activePointerTypeRef.current = e.pointerType;
    latestDragClientRef.current = { x: e.clientX, y: e.clientY };
    draftStartScreenRef.current = { x: e.clientX, y: e.clientY };
    draftMovedPastThresholdRef.current = e.pointerType !== 'touch';
    captureSvgPointer(e.pointerId);
    onShapeInteractionChangeRef.current({
      active: true,
      pageNumber,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      state: 'cropping',
    });

    if (activeTool === 'freeform') {
      const pts = [pdfPt];
      freeformDraftRef.current = pts;
      setFreeformDraft(pts);
      return;
    }

    if (activeTool === 'fixed') {
      if (e.pointerType === 'touch') {
        activePointerIdRef.current = null;
        activePointerTypeRef.current = null;
        latestDragClientRef.current = null;
        draftStartScreenRef.current = null;
        draftMovedPastThresholdRef.current = false;
        onShapeInteractionChangeRef.current({
          active: false,
          pageNumber,
          pointerId: null,
          pointerType: null,
          state: 'idle',
        });
        pendingTouchTapRef.current = {
          pointerId: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          kind: 'fixed-crop',
          pdfPt,
        };
        return;
      }
      const fixedRect = createFixedDimensionRect(
        pdfPt,
        settings.fixedWidthPx,
        settings.fixedHeightPx,
        settings.defaultDpi,
        pageSizePt.widthPt,
        pageSizePt.heightPt
      );
      const next = {
        startPt: pdfPt,
        rect: fixedRect,
        shape: 'rect' as CropShape,
      };
      dragDraftRef.current = next;
      setDragDraft(next);
      return;
    }

    const shape: CropShape =
      activeTool === 'circle'
        ? 'circle'
        : activeTool === 'ellipse'
        ? 'ellipse'
        : 'rect';

    const next = {
      startPt: pdfPt,
      rect: { x: pdfPt.x, y: pdfPt.y, width: 0, height: 0 },
      shape,
    };
    dragDraftRef.current = next;
    setDragDraft(next);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (handleDragRef.current || pointEditDragRef.current || dragDraftRef.current || freeformDraftRef.current) {
      if (activePointerIdRef.current === null || e.pointerId === activePointerIdRef.current) {
        latestDragClientRef.current = { x: e.clientX, y: e.clientY };
      }
      return;
    }
    if (settings.showGuides) {
      const screenPt = getLocalScreenPt(e);
      setHoverPdfPt(toPdfPt(screenPt));
    }
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const pendingTap = pendingTouchTapRef.current;
    if (pendingTap && pendingTap.pointerId === e.pointerId) {
      pendingTouchTapRef.current = null;
      const moveDist = Math.hypot(e.clientX - pendingTap.x, e.clientY - pendingTap.y);
      if (!isMultiTouchActiveRef.current && moveDist <= 12) {
        if (pendingTap.kind === 'clear-select') {
          onSelectCrop(null);
        } else if (pendingTap.kind === 'polygon-point' && pendingTap.pdfPt && pendingTap.screenPt) {
          if (polygonDraft.length >= 3) {
            const firstScreen = pdfToScreenPoint(
              polygonDraft[0],
              zoom,
              displayRotation,
              pageSizePt.widthPt,
              pageSizePt.heightPt
            );
            const dist = Math.hypot(
              pendingTap.screenPt.x - firstScreen.x,
              pendingTap.screenPt.y - firstScreen.y
            );
            if (dist <= 16) {
              commitPolygon();
              return;
            }
          }
          setPolygonDraft((prev) => [...prev, pendingTap.pdfPt!]);
        } else if (pendingTap.kind === 'fixed-crop' && pendingTap.pdfPt) {
          const fixedRect = createFixedDimensionRect(
            pendingTap.pdfPt,
            settings.fixedWidthPx,
            settings.fixedHeightPx,
            settings.defaultDpi,
            pageSizePt.widthPt,
            pageSizePt.heightPt
          );
          if (fixedRect.width >= 3 && fixedRect.height >= 3) {
            onCreateCrop({
              pageNumber,
              shape: 'rect',
              rect: fixedRect,
              aspectRatioLocked: getActiveAspectRatio(),
            });
          }
        }
      }
      return;
    }

    if (
      (activePointerIdRef.current === null || e.pointerId === activePointerIdRef.current) &&
      (handleDragRef.current || pointEditDragRef.current || dragDraftRef.current || freeformDraftRef.current)
    ) {
      commitActiveInteraction(e.clientX, e.clientY);
    }
  };

  const startPointEditDrag = (
    e: React.PointerEvent,
    crop: CropRegion,
    kind: 'vertex' | 'cp' | 'segment',
    vertexIndex: number,
    options?: { cpWhich?: 'cpIn' | 'cpOut'; segmentT?: number }
  ) => {
    if (e.pointerType === 'touch' && isMultiTouchActiveRef.current) return;
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startVertices = cropToEditVertices(crop);
    if (kind === 'vertex' && (e.ctrlKey || e.metaKey)) {
      const deleted = deleteVertex(startVertices, vertexIndex);
      if (deleted) {
        onCommitEditedVertices(crop, deleted);
        onSelectVertexIndex(Math.min(vertexIndex, deleted.length - 1));
      }
      return;
    }
    if (kind === 'segment' && (e.ctrlKey || e.metaKey)) {
      const { vertices: inserted, insertedIndex } = insertVertexOnSegment(
        startVertices,
        vertexIndex,
        options?.segmentT ?? 0.5,
        pageSizePt.widthPt,
        pageSizePt.heightPt
      );
      onCommitEditedVertices(crop, inserted);
      onSelectVertexIndex(insertedIndex);
      return;
    }

    if (kind === 'vertex' || kind === 'cp') {
      onSelectVertexIndex(vertexIndex);
    }

    const isTouch = e.pointerType === 'touch';
    activePointerIdRef.current = e.pointerId;
    activePointerTypeRef.current = e.pointerType;
    latestDragClientRef.current = { x: e.clientX, y: e.clientY };
    captureSvgPointer(e.pointerId);
    onShapeInteractionChangeRef.current({
      active: true,
      pageNumber,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      state: 'resizing',
    });
    const container = scrollContainerRef.current;
    const nextDrag: PointEditDragState = {
      crop,
      kind,
      vertexIndex,
      cpWhich: options?.cpWhich,
      segmentT: options?.segmentT,
      startVertices,
      previewVertices: startVertices,
      previewRect: computeVerticesBoundingBox(startVertices),
      startScreen: { x: e.clientX, y: e.clientY },
      startScroll: { left: container?.scrollLeft ?? 0, top: container?.scrollTop ?? 0 },
      isTouch,
      hasMovedPastThreshold: !isTouch,
    };
    pointEditDragRef.current = nextDrag;
    setPointEditDrag(nextDrag);
  };

  const startHandleDrag = (
    e: React.PointerEvent,
    crop: CropRegion,
    handle: ResizeHandle
  ) => {
    if (e.pointerType === 'touch' && isMultiTouchActiveRef.current) return;
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const isTouch = e.pointerType === 'touch';
    activePointerIdRef.current = e.pointerId;
    activePointerTypeRef.current = e.pointerType;
    latestDragClientRef.current = { x: e.clientX, y: e.clientY };
    captureSvgPointer(e.pointerId);
    const needsSelect = !selectedIdSet.has(crop.id);
    if (needsSelect) {
      onToggleSelectCrop(crop.id, false);
    }
    onShapeInteractionChangeRef.current({
      active: true,
      pageNumber,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      state: handle === 'move' ? 'dragging' : 'resizing',
    });
    let groupPeers:
      | Record<
          string,
          {
            crop: CropRegion;
            previewRect: PdfRect;
            previewPoints?: PdfPoint[];
            previewVertices?: CropVertex[];
          }
        >
      | undefined;
    if (handle === 'move' && selectedIdSet.has(crop.id) && selectedIdSet.size > 1) {
      const peersOnPage = pageCrops.filter((c) => selectedIdSet.has(c.id));
      if (peersOnPage.length > 1) {
        groupPeers = {};
        for (const p of peersOnPage) {
          groupPeers[p.id] = {
            crop: p,
            previewRect: p.rect,
            previewPoints: p.points,
            previewVertices: p.vertices,
          };
        }
      }
    }
    const container = scrollContainerRef.current;
    const nextDrag: HandleDragState = {
      crop,
      handle,
      startScreen: { x: e.clientX, y: e.clientY },
      startScroll: { left: container?.scrollLeft ?? 0, top: container?.scrollTop ?? 0 },
      previewRect: crop.rect,
      previewPoints: crop.points,
      previewVertices: crop.vertices,
      groupPeers,
      isTouch,
      hasMovedPastThreshold: !isTouch,
      pendingSelect: false,
    };
    handleDragRef.current = nextDrag;
    setHandleDrag(nextDrag);
  };

  const renderShapeSvg = (
    shape: CropShape,
    rectPt: PdfRect,
    pointsPt: PdfPoint[] | undefined,
    verticesPt: CropVertex[] | undefined,
    stroke: string,
    fill: string,
    strokeDasharray?: string,
    strokeWidth = 2
  ) => {
    const sr = pdfRectToScreenRect(
      rectPt,
      zoom,
      displayRotation,
      pageSizePt.widthPt,
      pageSizePt.heightPt
    );
    if (verticesPt && verticesPt.length >= 3) {
      const d = verticesToSvgPath(verticesPt, (p) =>
        pdfToScreenPoint(p, zoom, displayRotation, pageSizePt.widthPt, pageSizePt.heightPt)
      );
      return (
        <path
          d={d}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeDasharray={strokeDasharray}
          fill={fill}
        />
      );
    }
    if (shape === 'circle' || shape === 'ellipse') {
      return (
        <ellipse
          cx={sr.x + sr.width / 2}
          cy={sr.y + sr.height / 2}
          rx={sr.width / 2}
          ry={sr.height / 2}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeDasharray={strokeDasharray}
          fill={fill}
        />
      );
    }
    if ((shape === 'polygon' || shape === 'freeform') && pointsPt && pointsPt.length >= 2) {
      const ptsAttr = pointsPt
        .map((p) => {
          const sp = pdfToScreenPoint(p, zoom, displayRotation, pageSizePt.widthPt, pageSizePt.heightPt);
          return `${sp.x},${sp.y}`;
        })
        .join(' ');
      return (
        <polygon
          points={ptsAttr}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeDasharray={strokeDasharray}
          fill={fill}
        />
      );
    }
    return (
      <rect
        x={sr.x}
        y={sr.y}
        width={sr.width}
        height={sr.height}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        fill={fill}
      />
    );
  };

  const cursorClass =
    activeTool === 'pan'
      ? 'cursor-grab active:cursor-grabbing'
      : activeTool === 'select'
      ? 'cursor-default'
      : 'cursor-crosshair';

  const activeRectForHud =
    pointEditDrag?.previewRect ||
    handleDrag?.previewRect ||
    dragDraft?.rect ||
    (freeformDraft && freeformDraft.length >= 2 ? computePointsBoundingBox(freeformDraft) : null);

  const activePxHud = activeRectForHud
    ? computeOutputPixelSize(activeRectForHud, settings.defaultDpi)
    : null;

  return (
    <div
      ref={(el) => {
        wrapperRef.current = el;
        registerPageRef(pageNumber, el);
      }}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      data-page-number={pageNumber}
      className="relative mx-auto bg-white shadow-sm border border-slate-300 dark:border-slate-700 shrink-0 overflow-visible [contain:layout]"
      style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
    >
      <canvas
        ref={canvasRef}
        data-testid={`pdf-page-canvas-${pageNumber}`}
        style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
        className="block select-none bg-white"
      />

      {isRendering && (
        <div className="absolute top-2 end-2 px-2 py-1 rounded bg-slate-900/75 text-white text-[11px] font-medium pointer-events-none">
          {t(lang, 'loadingPage')}
        </div>
      )}

      {/* Interactive SVG Crop Overlay */}
      <svg
        ref={svgRef}
        style={{ direction: 'ltr', WebkitTouchCallout: 'none' }}
        data-testid={`crop-overlay-${pageNumber}`}
        data-polygon-draft={activeTool === 'polygon' && polygonDraft.length > 0 ? 'true' : undefined}
        width={cssWidth}
        height={cssHeight}
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handleSvgPointerMove}
        onPointerUp={handleSvgPointerUp}
        onPointerCancel={(e) => {
          if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
            return;
          }
          cancelAllDrags();
        }}
        onPointerLeave={() => setHoverPdfPt(null)}
        onDoubleClick={() => {
          if (activeTool === 'polygon' && polygonDraft.length >= 3) {
            commitPolygon();
          }
        }}
        className={`absolute inset-0 overflow-visible select-none touch-none ${cursorClass}`}
      >
        {/* Alignment Crosshair Guides */}
        {settings.showGuides && hoverPdfPt && !handleDrag && (
          (() => {
            const sp = pdfToScreenPoint(
              hoverPdfPt,
              zoom,
              displayRotation,
              pageSizePt.widthPt,
              pageSizePt.heightPt
            );
            return (
              <g pointerEvents="none" opacity={0.45}>
                <line x1={sp.x} y1={0} x2={sp.x} y2={cssHeight} stroke="#2563eb" strokeDasharray="4 4" strokeWidth={1} />
                <line x1={0} y1={sp.y} x2={cssWidth} y2={sp.y} stroke="#2563eb" strokeDasharray="4 4" strokeWidth={1} />
              </g>
            );
          })()
        )}

        {/* Existing Crops on this Page */}
        {pageCrops.map((crop) => {
          const isSelected = selectedIdSet.has(crop.id);
          const isEditingPoints = editingPointsCropId === crop.id && isSelected && selectedIdSet.size <= 1;
          const isHighlighted = crop.id === highlightedCropId;
          const activePointDrag = pointEditDrag && pointEditDrag.crop.id === crop.id ? pointEditDrag : null;
          const peerPreview = handleDrag?.groupPeers?.[crop.id];
          const effectiveRect = activePointDrag
            ? activePointDrag.previewRect
            : peerPreview
            ? peerPreview.previewRect
            : handleDrag && handleDrag.crop.id === crop.id
            ? handleDrag.previewRect
            : crop.rect;
          const effectivePoints = peerPreview
            ? peerPreview.previewPoints
            : handleDrag && handleDrag.crop.id === crop.id
            ? handleDrag.previewPoints
            : crop.points;
          const effectiveVertices = activePointDrag
            ? activePointDrag.previewVertices
            : peerPreview
            ? peerPreview.previewVertices
            : handleDrag && handleDrag.crop.id === crop.id
            ? handleDrag.previewVertices
            : isEditingPoints
            ? cropToEditVertices(crop)
            : crop.vertices;

          const sr = pdfRectToScreenRect(
            effectiveRect,
            zoom,
            displayRotation,
            pageSizePt.widthPt,
            pageSizePt.heightPt
          );

          const stroke = isEditingPoints
            ? '#0284c7'
            : isHighlighted
            ? '#f59e0b'
            : isSelected
            ? '#2563eb'
            : '#0f766e';
          const fill = isSelected
            ? 'rgba(37, 99, 235, 0.14)'
            : 'rgba(15, 118, 110, 0.08)';

          // Render edge handles first and corners last so corner handles never lose hit priority on small crops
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
          const minDim = Math.min(sr.width, sr.height);
          const isCoarsePointer =
            typeof window !== 'undefined' &&
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(pointer: coarse)').matches;
          const isMobileOrTablet = devicePreview === 'mobile' || devicePreview === 'tablet';
          const touchFriendly = isCoarsePointer || isMobileOrTablet;
          const fullHit = touchFriendly ? 32 : 22;
          const edgeHitSize = minDim < 48 ? Math.max(10, Math.floor(minDim * 0.42)) : fullHit;
          const cornerHitSize = minDim < 48 ? Math.max(12, Math.floor(minDim * 0.52)) : fullHit;
          const handleVisualSize = touchFriendly ? 11 : 9;

          const activeVertexIdx = isEditingPoints ? (selectedVertexIndex ?? 0) : -1;
          const editVerticesList = isEditingPoints ? effectiveVertices || [] : [];
          const nVerts = editVerticesList.length;

          return (
            <g
              key={crop.id}
              data-crop-id={crop.id}
              data-selected={isSelected ? 'true' : 'false'}
              data-edit-points-active={isEditingPoints ? 'true' : undefined}
            >
              {/* Interactive Body */}
              <g
                onPointerDown={(e) => {
                  if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                    e.stopPropagation();
                    e.preventDefault();
                    onToggleSelectCrop(crop.id, true);
                    return;
                  }
                  if (e.button !== 0) return;
                  const targetKind: SurfaceTargetKind = isSelected ? 'selected-body' : 'unselected-body';
                  const bodyAction = resolveSurfacePointerAction({
                    devicePreview,
                    activeTool,
                    targetKind,
                    pointerType: e.pointerType,
                    altKey: e.altKey,
                  });
                  if (bodyAction === 'move-crop' || bodyAction === 'select-and-move') {
                    startHandleDrag(e, crop, 'move');
                    return;
                  }
                  if (bodyAction === 'pan-or-tap-select') {
                    e.preventDefault();
                    e.stopPropagation();
                    onStartPan(e, () => onToggleSelectCrop(crop.id, false));
                  }
                }}
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey || activeTool === 'select') {
                    e.stopPropagation();
                  }
                }}
                style={{ cursor: activeTool === 'select' || isSelected ? 'move' : 'inherit' }}
              >
                {renderShapeSvg(
                  crop.shape,
                  effectiveRect,
                  effectivePoints,
                  effectiveVertices,
                  stroke,
                  fill,
                  undefined,
                  isSelected || isHighlighted ? 2.4 : 1.5
                )}
              </g>

              {/* Crop Name Tag */}
              <g pointerEvents="none">
                <rect
                  x={sr.x}
                  y={Math.max(0, sr.y - 20)}
                  width={Math.min(180, Math.max(64, crop.name.length * 7 + 16))}
                  height={18}
                  rx={3}
                  fill={isSelected ? '#2563eb' : '#0f172a'}
                  opacity={0.88}
                />
                <text
                  x={sr.x + 6}
                  y={Math.max(13, sr.y - 7)}
                  textAnchor="start"
                  fill="#ffffff"
                  fontSize="11"
                  fontFamily="var(--font-sans)"
                >
                  {crop.name}
                </text>
              </g>

              {/* Center Crosshair */}
              {isSelected && settings.showCenterCrosshair && (
                <g pointerEvents="none" stroke="#2563eb" strokeWidth={1}>
                  <line
                    x1={sr.x + sr.width / 2 - 6}
                    y1={sr.y + sr.height / 2}
                    x2={sr.x + sr.width / 2 + 6}
                    y2={sr.y + sr.height / 2}
                  />
                  <line
                    x1={sr.x + sr.width / 2}
                    y1={sr.y + sr.height / 2 - 6}
                    x2={sr.x + sr.width / 2}
                    y2={sr.y + sr.height / 2 + 6}
                  />
                </g>
              )}

              {/* PowerPoint-style Edit Points Mode: interactive segments, Bezier tangent handles, and anchor vertices */}
              {isEditingPoints && editVerticesList.length >= 3 ? (
                <g data-edit-points-layer={crop.id}>
                  {/* Interactive Segment Hit Paths (drag to bend curve, Ctrl+Click or Double-Click to add vertex, Right-Click for segment menu) */}
                  {editVerticesList.map((v0, segIdx) => {
                    const v1 = editVerticesList[(segIdx + 1) % nVerts];
                    const p0 = pdfToScreenPoint(v0, zoom, displayRotation, pageSizePt.widthPt, pageSizePt.heightPt);
                    const p1 = pdfToScreenPoint(v1, zoom, displayRotation, pageSizePt.widthPt, pageSizePt.heightPt);
                    const curved = isSegmentCurved(v0, v1);
                    const c1 = curved
                      ? pdfToScreenPoint(v0.cpOut || v0, zoom, displayRotation, pageSizePt.widthPt, pageSizePt.heightPt)
                      : null;
                    const c2 = curved
                      ? pdfToScreenPoint(v1.cpIn || v1, zoom, displayRotation, pageSizePt.widthPt, pageSizePt.heightPt)
                      : null;
                    const segD = curved && c1 && c2
                      ? `M ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} C ${c1.x.toFixed(2)} ${c1.y.toFixed(2)}, ${c2.x.toFixed(2)} ${c2.y.toFixed(2)}, ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`
                      : `M ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} L ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;

                    return (
                      <path
                        key={`seg-${segIdx}`}
                        data-edit-segment={segIdx}
                        data-edit-crop-id={crop.id}
                        d={segD}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={touchFriendly ? 20 : 14}
                        style={{ cursor: 'crosshair' }}
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          const sp = getLocalScreenPt(e);
                          const pp = toPdfPt(sp);
                          // Approximate segment t along chord for direct bending or Ctrl+click insertion
                          const dx = v1.x - v0.x;
                          const dy = v1.y - v0.y;
                          const lenSq = dx * dx + dy * dy;
                          const tApprox =
                            lenSq > 1e-6
                              ? Math.min(0.9, Math.max(0.1, ((pp.x - v0.x) * dx + (pp.y - v0.y) * dy) / lenSq))
                              : 0.5;
                          startPointEditDrag(e, crop, 'segment', segIdx, { segmentT: tApprox });
                        }}
                        onDoubleClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          const sp = getLocalScreenPtFromClient(e.clientX, e.clientY);
                          const pp = toPdfPt(sp);
                          const dx = v1.x - v0.x;
                          const dy = v1.y - v0.y;
                          const lenSq = dx * dx + dy * dy;
                          const tApprox =
                            lenSq > 1e-6
                              ? Math.min(0.9, Math.max(0.1, ((pp.x - v0.x) * dx + (pp.y - v0.y) * dy) / lenSq))
                              : 0.5;
                          const { vertices: inserted, insertedIndex } = insertVertexOnSegment(
                            editVerticesList,
                            segIdx,
                            tApprox,
                            pageSizePt.widthPt,
                            pageSizePt.heightPt
                          );
                          onCommitEditedVertices(crop, inserted);
                          onSelectVertexIndex(insertedIndex);
                        }}
                      />
                    );
                  })}

                  {/* Cubic Bezier Tangent Control Handles for Active Vertex & Neighbor Segment Ends */}
                  {editVerticesList.map((v, vIdx) => {
                    const prevIdx = (activeVertexIdx - 1 + nVerts) % nVerts;
                    const nextIdx = (activeVertexIdx + 1) % nVerts;
                    const showIn =
                      Boolean(v.cpIn) &&
                      (vIdx === activeVertexIdx ||
                        vIdx === nextIdx ||
                        (activePointDrag?.kind === 'cp' &&
                          activePointDrag.vertexIndex === vIdx &&
                          activePointDrag.cpWhich === 'cpIn'));
                    const showOut =
                      Boolean(v.cpOut) &&
                      (vIdx === activeVertexIdx ||
                        vIdx === prevIdx ||
                        (activePointDrag?.kind === 'cp' &&
                          activePointDrag.vertexIndex === vIdx &&
                          activePointDrag.cpWhich === 'cpOut'));
                    if (!showIn && !showOut) return null;

                    const sv = pdfToScreenPoint(v, zoom, displayRotation, pageSizePt.widthPt, pageSizePt.heightPt);
                    const sIn = showIn && v.cpIn
                      ? pdfToScreenPoint(v.cpIn, zoom, displayRotation, pageSizePt.widthPt, pageSizePt.heightPt)
                      : null;
                    const sOut = showOut && v.cpOut
                      ? pdfToScreenPoint(v.cpOut, zoom, displayRotation, pageSizePt.widthPt, pageSizePt.heightPt)
                      : null;
                    const cpHit = touchFriendly ? 24 : 18;

                    return (
                      <g key={`cps-${vIdx}`}>
                        {sIn && (
                          <>
                            <line
                              x1={sv.x}
                              y1={sv.y}
                              x2={sIn.x}
                              y2={sIn.y}
                              stroke="#0284c7"
                              strokeWidth={1.25}
                              strokeDasharray="3 2"
                              pointerEvents="none"
                            />
                            <rect
                              x={sIn.x - cpHit / 2}
                              y={sIn.y - cpHit / 2}
                              width={cpHit}
                              height={cpHit}
                              fill="transparent"
                              data-edit-cp="in"
                              data-edit-vertex-index={vIdx}
                              style={{ cursor: 'grab' }}
                              onPointerDown={(e) =>
                                startPointEditDrag(e, crop, 'cp', vIdx, { cpWhich: 'cpIn' })
                              }
                            />
                            <rect
                              x={sIn.x - 4}
                              y={sIn.y - 4}
                              width={8}
                              height={8}
                              fill="#ffffff"
                              stroke="#0284c7"
                              strokeWidth={1.8}
                              pointerEvents="none"
                            />
                          </>
                        )}
                        {sOut && (
                          <>
                            <line
                              x1={sv.x}
                              y1={sv.y}
                              x2={sOut.x}
                              y2={sOut.y}
                              stroke="#0284c7"
                              strokeWidth={1.25}
                              strokeDasharray="3 2"
                              pointerEvents="none"
                            />
                            <rect
                              x={sOut.x - cpHit / 2}
                              y={sOut.y - cpHit / 2}
                              width={cpHit}
                              height={cpHit}
                              fill="transparent"
                              data-edit-cp="out"
                              data-edit-vertex-index={vIdx}
                              style={{ cursor: 'grab' }}
                              onPointerDown={(e) =>
                                startPointEditDrag(e, crop, 'cp', vIdx, { cpWhich: 'cpOut' })
                              }
                            />
                            <rect
                              x={sOut.x - 4}
                              y={sOut.y - 4}
                              width={8}
                              height={8}
                              fill="#ffffff"
                              stroke="#0284c7"
                              strokeWidth={1.8}
                              pointerEvents="none"
                            />
                          </>
                        )}
                      </g>
                    );
                  })}

                  {/* PowerPoint-style Anchor Vertices */}
                  {editVerticesList.map((v, vIdx) => {
                    const sv = pdfToScreenPoint(v, zoom, displayRotation, pageSizePt.widthPt, pageSizePt.heightPt);
                    const isFocused = vIdx === activeVertexIdx;
                    const vSize = isFocused ? (touchFriendly ? 12 : 10) : (touchFriendly ? 10 : 8);
                    const vHit = touchFriendly ? 28 : 22;
                    return (
                      <g key={`v-${vIdx}`} data-edit-vertex={vIdx} data-edit-crop-id={crop.id}>
                        <rect
                          x={sv.x - vHit / 2}
                          y={sv.y - vHit / 2}
                          width={vHit}
                          height={vHit}
                          fill="transparent"
                          style={{ cursor: 'move' }}
                          onPointerDown={(e) => startPointEditDrag(e, crop, 'vertex', vIdx)}
                        />
                        <rect
                          x={sv.x - vSize / 2}
                          y={sv.y - vSize / 2}
                          width={vSize}
                          height={vSize}
                          rx={1}
                          fill={isFocused ? '#2563eb' : '#0f172a'}
                          stroke="#ffffff"
                          strokeWidth={1.8}
                          pointerEvents="none"
                        />
                      </g>
                    );
                  })}
                </g>
              ) : (
                /* 8 Resize Handles (edges first, corners last with adaptive hit targets) */
                isSelected &&
                selectedIdSet.size <= 1 &&
                handles.map((h) => {
                  const hit = h.isCorner ? cornerHitSize : edgeHitSize;
                  return (
                    <g key={h.id} data-handle={h.id}>
                      <rect
                        x={h.cx - hit / 2}
                        y={h.cy - hit / 2}
                        width={hit}
                        height={hit}
                        fill="transparent"
                        style={{ cursor: h.cursor }}
                        onPointerDown={(e) => startHandleDrag(e, crop, h.id)}
                      />
                      <rect
                        x={h.cx - handleVisualSize / 2}
                        y={h.cy - handleVisualSize / 2}
                        width={handleVisualSize}
                        height={handleVisualSize}
                        rx={1.5}
                        fill="#ffffff"
                        stroke="#2563eb"
                        strokeWidth={1.8}
                        pointerEvents="none"
                      />
                    </g>
                  );
                })
              )}
            </g>
          );
        })}

        {/* Active Drag Draft */}
        {dragDraft &&
          dragDraft.rect.width > 0 &&
          renderShapeSvg(
            dragDraft.shape,
            dragDraft.rect,
            undefined,
            undefined,
            '#2563eb',
            'rgba(37, 99, 235, 0.14)',
            '5 3'
          )}

        {/* Active Freeform Draft */}
        {freeformDraft && freeformDraft.length >= 2 && (
          <polyline
            points={freeformDraft
              .map((p) => {
                const sp = pdfToScreenPoint(
                  p,
                  zoom,
                  displayRotation,
                  pageSizePt.widthPt,
                  pageSizePt.heightPt
                );
                return `${sp.x},${sp.y}`;
              })
              .join(' ')}
            fill="rgba(37, 99, 235, 0.12)"
            stroke="#2563eb"
            strokeWidth={2}
            strokeDasharray="4 2"
          />
        )}

        {/* Active Polygon Draft */}
        {polygonDraft.length > 0 && (
          <g pointerEvents="none">
            <polyline
              points={polygonDraft
                .map((p) => {
                  const sp = pdfToScreenPoint(
                    p,
                    zoom,
                    displayRotation,
                    pageSizePt.widthPt,
                    pageSizePt.heightPt
                  );
                  return `${sp.x},${sp.y}`;
                })
                .join(' ')}
              fill="rgba(37, 99, 235, 0.12)"
              stroke="#2563eb"
              strokeWidth={2}
            />
            {polygonDraft.map((p, idx) => {
              const sp = pdfToScreenPoint(
                p,
                zoom,
                displayRotation,
                pageSizePt.widthPt,
                pageSizePt.heightPt
              );
              return (
                <circle
                  key={idx}
                  cx={sp.x}
                  cy={sp.y}
                  r={idx === 0 ? 6 : 4}
                  fill={idx === 0 ? '#16a34a' : '#ffffff'}
                  stroke="#2563eb"
                  strokeWidth={2}
                />
              );
            })}
          </g>
        )}

        {/* Proposed Auto-Detected Region (Mandatory Preview Before Commit) */}
        {proposedRect &&
          renderShapeSvg(
            'rect',
            proposedRect,
            undefined,
            undefined,
            '#d97706',
            'rgba(217, 119, 6, 0.14)',
            '6 4',
            2.5
          )}
      </svg>

      {/* Live Dimension HUD during drawing/resizing */}
      {settings.showLiveDimensions && activeRectForHud && activePxHud && (
        <div className="absolute bottom-3 start-3 px-2.5 py-1 rounded bg-slate-900/90 text-white text-xs font-mono tabular-nums pointer-events-none shadow">
          {activePxHud.widthPx} × {activePxHud.heightPx} px · {settings.defaultDpi} DPI
        </div>
      )}

      {/* Polygon Helper Bar */}
      {activeTool === 'polygon' && polygonDraft.length > 0 && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 max-w-[calc(100%-16px)] w-max flex-wrap justify-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg rounded-lg px-3 py-1.5 flex items-center gap-2 sm:gap-3 text-xs z-20">
          <span className="text-slate-600 dark:text-slate-300">{t(lang, 'polygonHint')}</span>
          {polygonDraft.length >= 3 && (
            <button
              type="button"
              onClick={commitPolygon}
              className="px-2.5 py-1 rounded bg-blue-600 text-white font-semibold hover:bg-blue-700 whitespace-nowrap"
            >
              {t(lang, 'confirmPolygon')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setPolygonDraft([])}
            className="px-2 py-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {t(lang, 'cancel')}
          </button>
        </div>
      )}

      {/* Auto-Detect Preview Confirmation Banner */}
      {proposedRect && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 max-w-[calc(100%-16px)] w-max flex-wrap justify-center bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 shadow-lg rounded-lg px-3 py-2 flex items-center gap-2.5 sm:gap-3 text-xs z-30">
          <div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {t(lang, 'autoPreviewTitle')}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {t(lang, 'autoPreviewDesc')}
            </div>
          </div>
          <button
            type="button"
            onClick={onAcceptAutoProposal}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-700 whitespace-nowrap"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{t(lang, 'acceptProposal')}</span>
          </button>
          <button
            type="button"
            onClick={onDiscardAutoProposal}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            <span>{t(lang, 'discardProposal')}</span>
          </button>
        </div>
      )}
    </div>
  );
});

export const PdfViewport: React.FC<PdfViewportProps> = ({
  lang,
  pdfDoc,
  devicePreview = 'pc',
  pageCount,
  currentPage,
  zoom,
  viewMode,
  rotations,
  activeTool,
  settings,
  crops,
  selectedCropId,
  selectedCropIds,
  highlightedCropId,
  proposedAutoCrop,
  pageDimsMap,
  showThumbnails,
  showResults,
  toolbarsHidden,
  canUndo = false,
  canRedo = false,
  scrollContainerRef,
  onPageVisible,
  onPageChange,
  onUndo,
  onRedo,
  onSelectCrop,
  onToggleSelectCrop,
  onSelectTool,
  onZoomChange,
  onFitPage,
  onFitWidth,
  onResetView,
  onToggleViewMode,
  onToggleThumbnails,
  onToggleResults,
  onToggleToolbars,
  onDuplicateSelectedCrop,
  onDeleteSelectedCrop,
  onUpdateSettings,
  onCreateCrop,
  onUpdateCropGeometry,
  onBatchUpdateCropsGeometry,
  onAcceptAutoProposal,
  onDiscardAutoProposal,
  onPageDimensionsLoaded,
}) => {
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const pageCancelFnsRef = useRef<Map<number, () => void>>(new Map());
  const pageSyncFnsRef = useRef<Map<number, () => void>>(new Map());
  const pagePromoteFnsRef = useRef<Map<number, (params: PromoteTouchShapeParams) => boolean>>(
    new Map()
  );
  const devicePreviewRef = useRef<DevicePreviewMode>(devicePreview);
  devicePreviewRef.current = devicePreview;
  const activeToolRef = useRef<CropTool>(activeTool);
  activeToolRef.current = activeTool;
  const lastTouchTimeRef = useRef<number>(0);
  const lastPointerTypeRef = useRef<string | null>(null);
  const currentPageRef = useRef<number>(currentPage);
  currentPageRef.current = currentPage;
  const pageCountRef = useRef<number>(pageCount);
  pageCountRef.current = pageCount;
  const zoomRef = useRef<number>(zoom);
  zoomRef.current = zoom;
  const langRef = useRef<UiLang>(lang);
  langRef.current = lang;
  const canUndoRef = useRef<boolean>(canUndo);
  canUndoRef.current = canUndo;
  const canRedoRef = useRef<boolean>(canRedo);
  canRedoRef.current = canRedo;
  const onUndoRef = useRef(onUndo);
  onUndoRef.current = onUndo;
  const onRedoRef = useRef(onRedo);
  onRedoRef.current = onRedo;
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;
  const onSelectCropRef = useRef(onSelectCrop);
  onSelectCropRef.current = onSelectCrop;
  const selectedCropIdSetRef = useRef<Set<string>>(new Set());
  selectedCropIdSetRef.current = new Set([
    ...selectedCropIds,
    ...(selectedCropId ? [selectedCropId] : []),
  ]);

  const zoomStageRef = useRef<HTMLDivElement | null>(null);
  const pinchBadgeRef = useRef<HTMLDivElement | null>(null);
  const pendingPinchCommitRef = useRef<{
    pageNumber: number;
    u: number;
    v: number;
    targetClientX: number;
    targetClientY: number;
  } | null>(null);
  const isMultiTouchActiveRef = useRef<boolean>(false);
  const activeShapeInteractionRef = useRef<{
    pageNumber: number;
    pointerId: number | null;
    pointerType: string | null;
    state: GestureActivityState;
  } | null>(null);
  const simultaneousPanActiveRef = useRef<boolean>(false);
  const longPressSelectRef = useRef<{
    pointerId: number;
    pointerType: string;
    button: number;
    pageNumber: number;
    cropId: string;
    startTime: number;
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    maxMovePx: number;
    timerId: number;
  } | null>(null);
  const clearLongPressSelect = useCallback(() => {
    const lp = longPressSelectRef.current;
    if (lp) {
      window.clearTimeout(lp.timerId);
      longPressSelectRef.current = null;
    }
  }, []);
  const activeTouchPointersRef = useRef<
    Map<
      number,
      {
        pointerId: number;
        pageNumber: number | null;
        startX: number;
        startY: number;
        currentX: number;
        currentY: number;
        cropId: string | null;
        handle: ResizeHandle | null;
        editKind: 'vertex' | 'cp' | 'segment' | null;
        editVertexIndex: number | null;
        editCpWhich?: 'cpIn' | 'cpOut';
        onControl: boolean;
      }
    >
  >(new Map());
  const lastScrollReportedPageRef = useRef<number>(currentPage);
  const programmaticScrollUntilRef = useRef<number>(0);
  const panStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
    isSimultaneousWithShape?: boolean;
  } | null>(null);
  const panCleanupRef = useRef<(() => void) | null>(null);

  type ContextMenuEditTarget =
    | { kind: 'vertex'; cropId: string; vertexIndex: number }
    | { kind: 'segment'; cropId: string; segmentIndex: number; t: number };

  const menuRef = useRef<HTMLDivElement | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    rawX: number;
    rawY: number;
    left: number;
    top: number;
    targetCropId: string | null;
    editTarget: ContextMenuEditTarget | null;
  } | null>(null);
  const contextMenuRef = useRef(contextMenu);
  contextMenuRef.current = contextMenu;
  const [menuZoomOpen, setMenuZoomOpen] = useState(false);
  const [editingPointsCropId, setEditingPointsCropId] = useState<string | null>(null);
  const [selectedVertexIndex, setSelectedVertexIndex] = useState<number | null>(null);
  const [gestureState, setGestureState] = useState<GestureActivityState>('idle');
  const [isShapeActiveState, setIsShapeActiveState] = useState<boolean>(false);
  const [isPanActiveState, setIsPanActiveState] = useState<boolean>(false);
  const [isAutoScrollingState, setIsAutoScrollingState] = useState<boolean>(false);
  const [isDualTouchOverrideState, setIsDualTouchOverrideState] = useState<boolean>(false);
  const [gestureFeedback, setGestureFeedback] = useState<string | null>(null);
  const gestureFeedbackTimerRef = useRef<number | null>(null);

  const activeTouchTapRef = useRef<{
    pointerId: number;
    downTime: number;
    clientX: number;
    clientY: number;
    targetKey: string;
    cropId: string | null;
    targetEl: HTMLElement | null;
    onPolygonDraft: boolean;
    maxMovePx: number;
  } | null>(null);
  const prevTouchTapRef = useRef<TouchTapCandidate | null>(null);
  const lastDoubleTapAtRef = useRef<number>(0);

  const editingPointsCrop = useMemo(
    () => (editingPointsCropId ? crops.find((c) => c.id === editingPointsCropId) || null : null),
    [crops, editingPointsCropId]
  );

  const editingPointsPageDims = useMemo(() => {
    if (!editingPointsCrop) return null;
    return pageDimsMap?.[editingPointsCrop.pageNumber] ?? { widthPt: 595, heightPt: 842 };
  }, [editingPointsCrop, pageDimsMap]);

  // Exit Edit Points mode if crop disappears, selection switches away, multi-select activates, or tool changes away from select
  useEffect(() => {
    if (!editingPointsCropId) return;
    if (
      !editingPointsCrop ||
      activeTool !== 'select' ||
      selectedCropIds.length > 1 ||
      selectedCropId !== editingPointsCropId
    ) {
      setEditingPointsCropId(null);
      setSelectedVertexIndex(null);
    }
  }, [editingPointsCropId, editingPointsCrop, activeTool, selectedCropIds.length, selectedCropId]);

  // Exit Edit Points mode on Escape / Enter when context menu is closed
  useEffect(() => {
    if (!editingPointsCropId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (contextMenu) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        setEditingPointsCropId(null);
        setSelectedVertexIndex(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingPointsCropId, contextMenu]);

  const handleCommitEditedVertices = useCallback(
    (crop: CropRegion, nextVertices: CropVertex[]) => {
      if (nextVertices.length < 3) return;
      const nextRect = computeVerticesBoundingBox(nextVertices);
      const nextPoints = flattenVerticesToPoints(nextVertices);
      const nextShape: CropShape = crop.shape === 'freeform' ? 'freeform' : 'polygon';
      onUpdateCropGeometry(crop.id, nextRect, nextPoints, nextShape, nextVertices);
    },
    [onUpdateCropGeometry]
  );

  const showGestureFeedback = useCallback((label: string, durationMs = 900) => {
    setGestureFeedback(label);
    if (gestureFeedbackTimerRef.current !== null) {
      window.clearTimeout(gestureFeedbackTimerRef.current);
    }
    gestureFeedbackTimerRef.current = window.setTimeout(() => {
      gestureFeedbackTimerRef.current = null;
      setGestureFeedback(null);
    }, durationMs);
  }, []);

  const registerPageRef = useCallback((page: number, el: HTMLDivElement | null) => {
    if (el) pageElementsRef.current.set(page, el);
    else pageElementsRef.current.delete(page);
  }, []);

  const registerCancelDrags = useCallback((page: number, fn: (() => void) | null) => {
    if (fn) pageCancelFnsRef.current.set(page, fn);
    else pageCancelFnsRef.current.delete(page);
  }, []);

  const registerSyncDrag = useCallback((page: number, fn: (() => void) | null) => {
    if (fn) pageSyncFnsRef.current.set(page, fn);
    else pageSyncFnsRef.current.delete(page);
  }, []);

  const registerPromoteTouchShape = useCallback(
    (page: number, fn: ((params: PromoteTouchShapeParams) => boolean) | null) => {
      if (fn) pagePromoteFnsRef.current.set(page, fn);
      else pagePromoteFnsRef.current.delete(page);
    },
    []
  );

  const handleShapeInteractionChange = useCallback(
    (info: {
      active: boolean;
      pageNumber: number;
      pointerId: number | null;
      pointerType: string | null;
      state: GestureActivityState;
    }) => {
      if (info.active) {
        activeShapeInteractionRef.current = {
          pageNumber: info.pageNumber,
          pointerId: info.pointerId,
          pointerType: info.pointerType,
          state: info.state,
        };
        setIsShapeActiveState(true);
        if (!simultaneousPanActiveRef.current) {
          setGestureState(info.state);
        }
      } else {
        if (
          activeShapeInteractionRef.current &&
          activeShapeInteractionRef.current.pageNumber !== info.pageNumber
        ) {
          return;
        }
        activeShapeInteractionRef.current = null;
        setIsShapeActiveState(false);
        setGestureState(simultaneousPanActiveRef.current ? 'panning' : 'idle');
      }
    },
    []
  );

  const handleAutoScrollStateChange = useCallback((active: boolean) => {
    setIsAutoScrollingState(active);
    if (active) {
      setGestureState('auto-scrolling');
    } else if (simultaneousPanActiveRef.current) {
      setGestureState('panning');
    } else if (activeShapeInteractionRef.current) {
      setGestureState(activeShapeInteractionRef.current.state);
    } else {
      setGestureState('idle');
    }
  }, []);

  const cancelAllPageDrags = useCallback(() => {
    clearLongPressSelect();
    panCleanupRef.current?.();
    panStateRef.current = null;
    simultaneousPanActiveRef.current = false;
    setIsPanActiveState(false);
    activeShapeInteractionRef.current = null;
    setIsShapeActiveState(false);
    setIsAutoScrollingState(false);
    setGestureState('idle');
    pageCancelFnsRef.current.forEach((fn) => fn());
  }, [clearLongPressSelect]);

  useEffect(() => {
    if (devicePreview === 'mobile' || devicePreview === 'tablet') {
      setContextMenu(null);
    }
  }, [devicePreview]);

  const openContextMenuAt = useCallback(
    (
      clientX: number,
      clientY: number,
      options?: {
        targetCropId?: string | null;
        editTarget?: ContextMenuEditTarget | null;
      }
    ) => {
      setMenuZoomOpen(false);
      const initial = clampContextMenuPosition(
        clientX,
        clientY,
        options?.editTarget ? 250 : 372,
        options?.editTarget ? 320 : 450,
        window.innerWidth,
        window.innerHeight
      );
      setContextMenu({
        rawX: clientX,
        rawY: clientY,
        left: initial.left,
        top: initial.top,
        targetCropId: options?.targetCropId ?? null,
        editTarget: options?.editTarget ?? null,
      });
    },
    []
  );

  // Clamp right-click context menu inside viewport after render
  useLayoutEffect(() => {
    if (!contextMenu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const clamped = clampContextMenuPosition(
      contextMenu.rawX,
      contextMenu.rawY,
      rect.width,
      rect.height,
      window.innerWidth,
      window.innerHeight
    );
    if (clamped.left !== contextMenu.left || clamped.top !== contextMenu.top) {
      setContextMenu((prev) => (prev ? { ...prev, left: clamped.left, top: clamped.top } : null));
    }
  }, [contextMenu, menuZoomOpen]);

  // Dismiss context menu on outside click, Escape, or viewport scroll/resize
  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      setContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    const onClose = () => setContextMenu(null);
    const container = scrollContainerRef.current;

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onClose);
    container?.addEventListener('scroll', onClose, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onClose);
      container?.removeEventListener('scroll', onClose);
    };
  }, [contextMenu, scrollContainerRef]);

  // Track visible page in continuous scroll mode (rAF-throttled, avoids listener re-binding)
  useEffect(() => {
    if (viewMode !== 'continuous') return;
    const container = scrollContainerRef.current;
    if (!container) return;

    let rafId: number | null = null;

    const measureVisiblePage = () => {
      rafId = null;
      if (Date.now() < programmaticScrollUntilRef.current) return;

      const containerRect = container.getBoundingClientRect();
      const centerY = containerRect.top + containerRect.height / 2;
      let bestPage = currentPageRef.current;
      let bestDist = Infinity;
      pageElementsRef.current.forEach((el, pNum) => {
        const r = el.getBoundingClientRect();
        const elCenter = r.top + r.height / 2;
        const dist = Math.abs(elCenter - centerY);
        if (dist < bestDist) {
          bestDist = dist;
          bestPage = pNum;
        }
      });
      if (bestPage !== currentPageRef.current) {
        lastScrollReportedPageRef.current = bestPage;
        onPageVisible(bestPage);
      }
    };

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(measureVisiblePage);
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', handleScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [viewMode, scrollContainerRef, onPageVisible]);

  // Scroll to target page ONLY when page changes externally (thumbnail click, page input, locate crop)
  useEffect(() => {
    if (viewMode !== 'continuous') return;
    if (lastScrollReportedPageRef.current === currentPage) return;
    lastScrollReportedPageRef.current = currentPage;

    const el = pageElementsRef.current.get(currentPage);
    const container = scrollContainerRef.current;
    if (el && container) {
      const r = el.getBoundingClientRect();
      const cr = container.getBoundingClientRect();
      if (r.bottom < cr.top + 20 || r.top > cr.bottom - 20) {
        programmaticScrollUntilRef.current = Date.now() + 500;
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }, [currentPage, viewMode, scrollContainerRef]);

  const startPanAtPoint = useCallback(
    (params: {
      pointerId: number;
      clientX: number;
      clientY: number;
      pointerType: string;
      onTap?: () => void;
      isSimultaneousWithShape?: boolean;
      currentX?: number;
      currentY?: number;
    }) => {
      const {
        pointerId,
        clientX,
        clientY,
        pointerType,
        onTap,
        isSimultaneousWithShape = false,
        currentX,
        currentY,
      } = params;
      if (pointerType === 'touch' && isMultiTouchActiveRef.current && !isSimultaneousWithShape) {
        return;
      }
      const container = scrollContainerRef.current;
      if (!container) return;
      panCleanupRef.current?.();

      const startX = clientX;
      const startY = clientY;
      let maxMove = 0;

      try {
        container.setPointerCapture?.(pointerId);
      } catch {
        // Ignore synthetic PointerEvents without active capture entries
      }

      const initialScrollLeft = container.scrollLeft;
      const initialScrollTop = container.scrollTop;
      panStateRef.current = {
        pointerId,
        startX,
        startY,
        scrollLeft: initialScrollLeft,
        scrollTop: initialScrollTop,
        isSimultaneousWithShape,
      };
      simultaneousPanActiveRef.current = isSimultaneousWithShape;
      setIsPanActiveState(true);
      setGestureState('panning');

      if (currentX !== undefined && currentY !== undefined) {
        const dx0 = currentX - startX;
        const dy0 = currentY - startY;
        if (dx0 !== 0 || dy0 !== 0) {
          maxMove = Math.hypot(dx0, dy0);
          container.scrollLeft = initialScrollLeft - dx0;
          container.scrollTop = initialScrollTop - dy0;
        }
      }

      const cleanup = () => {
        try {
          if (container.hasPointerCapture?.(pointerId)) {
            container.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore release errors
        }
        panStateRef.current = null;
        panCleanupRef.current = null;
        simultaneousPanActiveRef.current = false;
        setIsPanActiveState(false);
        setGestureState(activeShapeInteractionRef.current?.state ?? 'idle');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('blur', onCancel);
      };

      const onMove = (ev: PointerEvent) => {
        if (!panStateRef.current || !scrollContainerRef.current) return;
        if (ev.pointerId !== pointerId) return;
        if (
          ev.pointerType === 'touch' &&
          isMultiTouchActiveRef.current &&
          !panStateRef.current.isSimultaneousWithShape
        ) {
          cleanup();
          return;
        }
        const dx = ev.clientX - panStateRef.current.startX;
        const dy = ev.clientY - panStateRef.current.startY;
        maxMove = Math.max(maxMove, Math.hypot(dx, dy));
        scrollContainerRef.current.scrollLeft = panStateRef.current.scrollLeft - dx;
        scrollContainerRef.current.scrollTop = panStateRef.current.scrollTop - dy;

        const activePage = activeShapeInteractionRef.current?.pageNumber;
        if (activePage !== undefined) {
          pageSyncFnsRef.current.get(activePage)?.();
        }
      };

      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const wasTap =
          maxMove < 6 &&
          !(
            ev.pointerType === 'touch' &&
            (isMultiTouchActiveRef.current || panStateRef.current?.isSimultaneousWithShape)
          );
        cleanup();
        if (wasTap && onTap) {
          onTap();
        }
      };

      const onCancel = (ev?: Event) => {
        if (ev && 'pointerId' in ev && (ev as PointerEvent).pointerId !== pointerId) return;
        cleanup();
      };

      panCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('blur', onCancel);
    },
    [scrollContainerRef]
  );

  const upgradePanToSimultaneous = useCallback(() => {
    if (!panStateRef.current) return;
    panStateRef.current.isSimultaneousWithShape = true;
    simultaneousPanActiveRef.current = true;
  }, []);

  const handleStartPan = useCallback(
    (
      e: React.PointerEvent,
      onTap?: () => void,
      options?: { isSimultaneousWithShape?: boolean }
    ) => {
      startPanAtPoint({
        pointerId: e.pointerId,
        clientX: e.clientX,
        clientY: e.clientY,
        pointerType: e.pointerType,
        onTap,
        isSimultaneousWithShape: Boolean(options?.isSimultaneousWithShape),
      });
    },
    [startPanAtPoint]
  );

  // Synchronously clear GPU pinch transform and anchor scroll position right after React commits new zoom dimensions
  useLayoutEffect(() => {
    const stage = zoomStageRef.current;
    if (stage) {
      stage.style.transform = '';
      stage.style.transformOrigin = '';
      stage.style.willChange = '';
    }
    const commit = pendingPinchCommitRef.current;
    pendingPinchCommitRef.current = null;
    const container = scrollContainerRef.current;
    if (!commit || !container) return;

    const pageEl = pageElementsRef.current.get(commit.pageNumber);
    if (!pageEl) return;
    const pr = pageEl.getBoundingClientRect();
    if (pr.width <= 0 || pr.height <= 0) return;

    const currentAnchorScreenX = pr.left + commit.u * pr.width;
    const currentAnchorScreenY = pr.top + commit.v * pr.height;
    container.scrollLeft += currentAnchorScreenX - commit.targetClientX;
    container.scrollTop += currentAnchorScreenY - commit.targetClientY;
  }, [zoom, scrollContainerRef]);

  // Multi-touch gestures (pinch-to-zoom, 2-finger tap undo, 3-finger redo/swipe) + simultaneous pan isolation; touch-and-hold NEVER triggers a context menu
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    let pinchRafId: number | null = null;
    let pinchBadgeTimer: number | null = null;
    let pendingTransform: {
      rawZoom: number;
      scaleRatio: number;
      tx: number;
      ty: number;
    } | null = null;

    let gesture: {
      startTime: number;
      fingerCountMax: number;
      pinch: {
        startDist: number;
        startZoom: number;
        rawZoom: number;
        startMidX: number;
        startMidY: number;
        lastMidX: number;
        lastMidY: number;
        anchorStageX: number;
        anchorStageY: number;
        anchorPageNumber: number;
        anchorU: number;
        anchorV: number;
        maxZoomDelta: number;
        totalMidMove: number;
      } | null;
      threeFinger: {
        startAvgX: number;
        startAvgY: number;
        maxMove: number;
        swiped: boolean;
      } | null;
    } | null = null;

    const showPinchBadge = (text: string) => {
      const badge = pinchBadgeRef.current;
      if (!badge) return;
      badge.textContent = text;
      badge.style.display = 'block';
      if (pinchBadgeTimer !== null) {
        window.clearTimeout(pinchBadgeTimer);
      }
      pinchBadgeTimer = window.setTimeout(() => {
        pinchBadgeTimer = null;
        if (pinchBadgeRef.current) {
          pinchBadgeRef.current.style.display = 'none';
        }
      }, 650);
    };

    const hidePinchBadgeImmediate = () => {
      if (pinchBadgeTimer !== null) {
        window.clearTimeout(pinchBadgeTimer);
        pinchBadgeTimer = null;
      }
      if (pinchBadgeRef.current) {
        pinchBadgeRef.current.style.display = 'none';
      }
    };

    const findAnchorPageForPoint = (clientX: number, clientY: number) => {
      let bestPage = currentPageRef.current;
      let bestDist = Infinity;
      pageElementsRef.current.forEach((el, pNum) => {
        const r = el.getBoundingClientRect();
        const cy = r.top + r.height / 2;
        const dist =
          clientY >= r.top && clientY <= r.bottom ? 0 : Math.abs(cy - clientY);
        if (dist < bestDist) {
          bestDist = dist;
          bestPage = pNum;
        }
      });
      const targetEl = pageElementsRef.current.get(bestPage);
      if (targetEl) {
        const r = targetEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          return {
            pageNumber: bestPage,
            u: (clientX - r.left) / r.width,
            v: (clientY - r.top) / r.height,
          };
        }
      }
      return { pageNumber: bestPage, u: 0.5, v: 0.5 };
    };

    const applyGpuPinchFrame = () => {
      pinchRafId = null;
      const tState = pendingTransform;
      if (!tState) return;
      pendingTransform = null;
      const stage = zoomStageRef.current;
      if (!stage) return;
      stage.style.transform = `translate3d(${tState.tx.toFixed(2)}px, ${tState.ty.toFixed(
        2
      )}px, 0) scale(${tState.scaleRatio.toFixed(5)})`;
    };

    const scheduleGpuPinchFrame = (next: {
      rawZoom: number;
      scaleRatio: number;
      tx: number;
      ty: number;
    }) => {
      pendingTransform = next;
      if (pinchRafId === null) {
        pinchRafId = window.requestAnimationFrame(applyGpuPinchFrame);
      }
    };

    const commitPinchIfActive = (pinch: NonNullable<NonNullable<typeof gesture>['pinch']>) => {
      if (pinchRafId !== null) {
        window.cancelAnimationFrame(pinchRafId);
        pinchRafId = null;
      }
      pendingTransform = null;

      const stage = zoomStageRef.current;
      const finalZoom = Math.min(
        4,
        Math.max(0.25, Math.round(pinch.rawZoom * 100) / 100)
      );
      const zoomChanged = Math.abs(finalZoom - zoomRef.current) >= 0.01;

      if (zoomChanged) {
        pendingPinchCommitRef.current = {
          pageNumber: pinch.anchorPageNumber,
          u: pinch.anchorU,
          v: pinch.anchorV,
          targetClientX: pinch.lastMidX,
          targetClientY: pinch.lastMidY,
        };
        onZoomChangeRef.current(finalZoom);
      } else {
        if (stage) {
          stage.style.transform = '';
          stage.style.transformOrigin = '';
          stage.style.willChange = '';
        }
        const panDx = pinch.lastMidX - pinch.startMidX;
        const panDy = pinch.lastMidY - pinch.startMidY;
        if (panDx !== 0 || panDy !== 0) {
          container.scrollLeft -= panDx;
          container.scrollTop -= panDy;
        }
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      lastTouchTimeRef.current = Date.now();
      lastPointerTypeRef.current = 'touch';

      const targetEl = e.target as HTMLElement | null;
      if (menuRef.current && targetEl && menuRef.current.contains(targetEl)) {
        return;
      }

      const touchTargetsShape = (t: EventTarget | null) => {
        const el = t as HTMLElement | null;
        return Boolean(
          el?.closest?.(
            '[data-crop-id], [data-handle], [data-edit-vertex], [data-edit-segment], [data-edit-cp], [data-edit-crop-id]'
          )
        );
      };

      // While either finger engages a shape/handle/edit-point, two fingers execute simultaneous Select/Edit + Pan without triggering pinch/cancel
      if (
        e.touches.length >= 2 &&
        (activeShapeInteractionRef.current !== null ||
          Array.from(e.touches).some((t) => touchTargetsShape(t.target)))
      ) {
        activeTouchTapRef.current = null;
        prevTouchTapRef.current = null;
        return;
      }

      if (e.touches.length === 1 && !isMultiTouchActiveRef.current) {
        gesture = {
          startTime: Date.now(),
          fingerCountMax: 1,
          pinch: null,
          threeFinger: null,
        };
        return;
      }

      if (e.touches.length === 2) {
        activeTouchTapRef.current = null;
        prevTouchTapRef.current = null;
        isMultiTouchActiveRef.current = true;
        cancelAllPageDrags();
        if (e.cancelable) e.preventDefault();

        const p1 = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        const p2 = { x: e.touches[1].clientX, y: e.touches[1].clientY };
        const startDist = Math.max(10, getTouchDistance(p1, p2));
        const mid = getTouchMidpoint(p1, p2);
        const startZoom = zoomRef.current;

        const stage = zoomStageRef.current;
        if (stage) {
          stage.style.transform = '';
          stage.style.transformOrigin = '0 0';
          stage.style.willChange = 'transform';
        }
        pendingPinchCommitRef.current = null;

        const stageRect = stage ? stage.getBoundingClientRect() : container.getBoundingClientRect();
        const anchorPage = findAnchorPageForPoint(mid.x, mid.y);

        gesture = {
          startTime: gesture?.startTime ?? Date.now(),
          fingerCountMax: Math.max(gesture?.fingerCountMax ?? 0, 2),
          pinch: {
            startDist,
            startZoom,
            rawZoom: startZoom,
            startMidX: mid.x,
            startMidY: mid.y,
            lastMidX: mid.x,
            lastMidY: mid.y,
            anchorStageX: mid.x - stageRect.left,
            anchorStageY: mid.y - stageRect.top,
            anchorPageNumber: anchorPage.pageNumber,
            anchorU: anchorPage.u,
            anchorV: anchorPage.v,
            maxZoomDelta: 0,
            totalMidMove: 0,
          },
          threeFinger: null,
        };
        return;
      }

      if (e.touches.length >= 3) {
        activeTouchTapRef.current = null;
        prevTouchTapRef.current = null;
        isMultiTouchActiveRef.current = true;
        cancelAllPageDrags();
        if (e.cancelable) e.preventDefault();

        if (gesture?.pinch) {
          commitPinchIfActive(gesture.pinch);
        }

        let sumX = 0;
        let sumY = 0;
        for (let i = 0; i < e.touches.length; i++) {
          sumX += e.touches[i].clientX;
          sumY += e.touches[i].clientY;
        }
        const avgX = sumX / e.touches.length;
        const avgY = sumY / e.touches.length;

        gesture = {
          startTime: gesture?.startTime ?? Date.now(),
          fingerCountMax: Math.max(gesture?.fingerCountMax ?? 0, e.touches.length),
          pinch: null,
          threeFinger: {
            startAvgX: avgX,
            startAvgY: avgY,
            maxMove: 0,
            swiped: false,
          },
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2 && activeShapeInteractionRef.current !== null) {
        if (e.cancelable) e.preventDefault();
        return;
      }
      if (!gesture) return;

      if (e.touches.length === 2 && gesture.pinch) {
        if (e.cancelable) e.preventDefault();
        const p1 = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        const p2 = { x: e.touches[1].clientX, y: e.touches[1].clientY };
        const dist = Math.max(10, getTouchDistance(p1, p2));
        const mid = getTouchMidpoint(p1, p2);

        const dxMid = mid.x - gesture.pinch.lastMidX;
        const dyMid = mid.y - gesture.pinch.lastMidY;
        gesture.pinch.totalMidMove += Math.hypot(dxMid, dyMid);
        gesture.pinch.lastMidX = mid.x;
        gesture.pinch.lastMidY = mid.y;

        const transform = computePinchPreviewTransform({
          startZoom: gesture.pinch.startZoom,
          startDist: gesture.pinch.startDist,
          currentDist: dist,
          startMidX: gesture.pinch.startMidX,
          startMidY: gesture.pinch.startMidY,
          currentMidX: mid.x,
          currentMidY: mid.y,
          anchorStageX: gesture.pinch.anchorStageX,
          anchorStageY: gesture.pinch.anchorStageY,
          deadzonePx: 4,
          minZoom: 0.25,
          maxZoom: 4,
        });

        gesture.pinch.rawZoom = transform.rawZoom;
        gesture.pinch.maxZoomDelta = Math.max(
          gesture.pinch.maxZoomDelta,
          Math.abs(transform.rawZoom - gesture.pinch.startZoom)
        );

        scheduleGpuPinchFrame(transform);
        if (gesture.pinch.maxZoomDelta >= 0.01) {
          showPinchBadge(`${Math.round(transform.rawZoom * 100)}%`);
        }
        return;
      }

      if (e.touches.length >= 3 && gesture.threeFinger) {
        if (e.cancelable) e.preventDefault();
        let sumX = 0;
        let sumY = 0;
        for (let i = 0; i < e.touches.length; i++) {
          sumX += e.touches[i].clientX;
          sumY += e.touches[i].clientY;
        }
        const avgX = sumX / e.touches.length;
        const avgY = sumY / e.touches.length;
        const dx = avgX - gesture.threeFinger.startAvgX;
        const dy = avgY - gesture.threeFinger.startAvgY;
        gesture.threeFinger.maxMove = Math.max(
          gesture.threeFinger.maxMove,
          Math.hypot(dx, dy)
        );

        if (!gesture.threeFinger.swiped) {
          const dir = detectMultiFingerSwipeDirection(dx, dy, 65);
          if (dir && onPageChangeRef.current && pageCountRef.current > 1) {
            gesture.threeFinger.swiped = true;
            const isRtl = langRef.current === 'ar';
            const delta = dir === 'left' ? (isRtl ? -1 : 1) : isRtl ? 1 : -1;
            const targetPage = Math.min(
              pageCountRef.current,
              Math.max(1, currentPageRef.current + delta)
            );
            if (targetPage !== currentPageRef.current) {
              onPageChangeRef.current(targetPage);
              showGestureFeedback(
                langRef.current === 'ar'
                  ? `صفحة ${targetPage} / ${pageCountRef.current}`
                  : `Page ${targetPage} / ${pageCountRef.current}`,
                1000
              );
            }
          }
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      lastTouchTimeRef.current = Date.now();
      lastPointerTypeRef.current = 'touch';

      if (Date.now() - lastDoubleTapAtRef.current < 80 && e.cancelable) {
        e.preventDefault();
      }

      if (activeShapeInteractionRef.current !== null && !gesture?.pinch && !gesture?.threeFinger) {
        return;
      }

      // If transitioning from 2 fingers -> 1 finger, commit pinch cleanly now while keeping multi-touch lock until all fingers lift
      if (e.touches.length > 0) {
        if (e.touches.length < 2 && gesture?.pinch) {
          const completedPinch = gesture.pinch;
          gesture.pinch = null;
          commitPinchIfActive(completedPinch);
        }
        return;
      }

      const active = gesture;
      gesture = null;
      isMultiTouchActiveRef.current = false;
      activeTouchPointersRef.current.clear();
      setIsDualTouchOverrideState(false);

      if (active?.pinch) {
        commitPinchIfActive(active.pinch);
      }

      if (!active) return;
      const elapsed = Date.now() - active.startTime;

      // Two-finger quick tap -> Undo
      if (
        active.fingerCountMax === 2 &&
        active.pinch &&
        active.pinch.maxZoomDelta < 0.05 &&
        active.pinch.totalMidMove < 14 &&
        elapsed < 300
      ) {
        if (canUndoRef.current && onUndoRef.current) {
          onUndoRef.current();
          showGestureFeedback(t(langRef.current, 'undo'), 850);
        }
        return;
      }

      // Three-finger quick tap -> Redo
      if (
        active.fingerCountMax >= 3 &&
        active.threeFinger &&
        !active.threeFinger.swiped &&
        active.threeFinger.maxMove < 18 &&
        elapsed < 320
      ) {
        if (canRedoRef.current && onRedoRef.current) {
          onRedoRef.current();
          showGestureFeedback(t(langRef.current, 'redo'), 850);
        }
      }
    };

    const onTouchCancel = () => {
      if (pinchRafId !== null) {
        window.cancelAnimationFrame(pinchRafId);
        pinchRafId = null;
      }
      pendingTransform = null;
      pendingPinchCommitRef.current = null;
      const stage = zoomStageRef.current;
      if (stage) {
        stage.style.transform = '';
        stage.style.transformOrigin = '';
        stage.style.willChange = '';
      }
      hidePinchBadgeImmediate();
      gesture = null;
      isMultiTouchActiveRef.current = false;
      activeTouchPointersRef.current.clear();
      setIsDualTouchOverrideState(false);
    };

    container.addEventListener('touchstart', onTouchStart, { passive: false });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEnd, { passive: false });
    container.addEventListener('touchcancel', onTouchCancel);
    return () => {
      if (pinchRafId !== null) window.cancelAnimationFrame(pinchRafId);
      hidePinchBadgeImmediate();
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
      container.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [scrollContainerRef, cancelAllPageDrags, showGestureFeedback]);

  const openContextMenuForTarget = useCallback(
    (
      targetEl: HTMLElement | null,
      clientX: number,
      clientY: number,
      options?: { isEmptySpaceDoubleTap?: boolean }
    ) => {
      const editVertexEl = targetEl?.closest?.('[data-edit-vertex]') as HTMLElement | null;
      if (editVertexEl && editingPointsCropId) {
        const vIdx = Number(editVertexEl.getAttribute('data-edit-vertex'));
        const editCropId = editVertexEl.getAttribute('data-edit-crop-id');
        if (editCropId === editingPointsCropId && Number.isInteger(vIdx)) {
          setSelectedVertexIndex(vIdx);
          openContextMenuAt(clientX, clientY, {
            targetCropId: editCropId,
            editTarget: { kind: 'vertex', cropId: editCropId, vertexIndex: vIdx },
          });
          return;
        }
      }

      const editSegEl = targetEl?.closest?.('[data-edit-segment]') as HTMLElement | null;
      if (editSegEl && editingPointsCrop && editingPointsPageDims) {
        const segIdx = Number(editSegEl.getAttribute('data-edit-segment'));
        const editCropId = editSegEl.getAttribute('data-edit-crop-id');
        if (editCropId === editingPointsCrop.id && Number.isInteger(segIdx)) {
          let tVal = 0.5;
          const pageEl = pageElementsRef.current.get(editingPointsCrop.pageNumber);
          if (pageEl) {
            const r = pageEl.getBoundingClientRect();
            const pdfPt = screenToPdfPoint(
              { x: clientX - r.left, y: clientY - r.top },
              zoom,
              rotations[editingPointsCrop.pageNumber] || 0,
              editingPointsPageDims.widthPt,
              editingPointsPageDims.heightPt
            );
            const verts = cropToEditVertices(editingPointsCrop);
            const hit = findClosestSegmentHit(verts, pdfPt);
            if (hit && hit.segmentIndex === segIdx) {
              tVal = Math.min(0.9, Math.max(0.1, hit.t));
            } else if (verts.length >= 3) {
              const v0 = verts[segIdx % verts.length];
              const v1 = verts[(segIdx + 1) % verts.length];
              const dx = v1.x - v0.x;
              const dy = v1.y - v0.y;
              const lenSq = dx * dx + dy * dy;
              if (lenSq > 1e-6) {
                tVal = Math.min(
                  0.9,
                  Math.max(0.1, ((pdfPt.x - v0.x) * dx + (pdfPt.y - v0.y) * dy) / lenSq)
                );
              }
            }
          }
          openContextMenuAt(clientX, clientY, {
            targetCropId: editCropId,
            editTarget: {
              kind: 'segment',
              cropId: editCropId,
              segmentIndex: segIdx,
              t: tVal,
            },
          });
          return;
        }
      }

      const clickedCropId =
        targetEl?.closest?.('[data-crop-id]')?.getAttribute('data-crop-id') || null;
      if (clickedCropId && !selectedCropIds.includes(clickedCropId) && selectedCropId !== clickedCropId) {
        onSelectCrop(clickedCropId);
      } else if (!clickedCropId && options?.isEmptySpaceDoubleTap) {
        onSelectCrop(null);
      }

      openContextMenuAt(clientX, clientY, {
        targetCropId: options?.isEmptySpaceDoubleTap && !clickedCropId
          ? null
          : clickedCropId ?? selectedCropId ?? selectedCropIds[0] ?? null,
        editTarget: null,
      });
    },
    [
      editingPointsCropId,
      editingPointsCrop,
      editingPointsPageDims,
      zoom,
      rotations,
      selectedCropIds,
      selectedCropId,
      onSelectCrop,
      openContextMenuAt,
    ]
  );

  // Touch Double-Tap detector using Pointer Events (same-target, short taps only; never fires on Touch and Hold)
  useEffect(() => {
    const onWindowPointerMove = (ev: PointerEvent) => {
      const activeTap = activeTouchTapRef.current;
      if (!activeTap || ev.pointerId !== activeTap.pointerId) return;
      const dist = Math.hypot(ev.clientX - activeTap.clientX, ev.clientY - activeTap.clientY);
      activeTap.maxMovePx = Math.max(activeTap.maxMovePx, dist);
      if (activeTap.maxMovePx > 12) {
        prevTouchTapRef.current = null;
      }
    };

    const onWindowPointerUp = (ev: PointerEvent) => {
      const activeTap = activeTouchTapRef.current;
      if (!activeTap || ev.pointerId !== activeTap.pointerId) return;
      activeTouchTapRef.current = null;

      if (
        ev.pointerType !== 'touch' ||
        isMultiTouchActiveRef.current ||
        activeTap.onPolygonDraft ||
        simultaneousPanActiveRef.current
      ) {
        prevTouchTapRef.current = null;
        return;
      }

      const moveDist = Math.hypot(ev.clientX - activeTap.clientX, ev.clientY - activeTap.clientY);
      const maxMove = Math.max(activeTap.maxMovePx, moveDist);
      const currentCandidate: TouchTapCandidate = {
        startTime: activeTap.downTime,
        endTime: Date.now(),
        x: ev.clientX,
        y: ev.clientY,
        movedDist: maxMove,
        targetKey: activeTap.targetKey,
        cropId: activeTap.cropId,
      };

      const evalResult = evaluateDoubleTapSequence(prevTouchTapRef.current, currentCandidate);
      prevTouchTapRef.current = evalResult.nextPrevTap;

      if (evalResult.matched) {
        lastDoubleTapAtRef.current = Date.now();
        cancelAllPageDrags();
        openContextMenuForTarget(activeTap.targetEl, ev.clientX, ev.clientY, {
          isEmptySpaceDoubleTap: activeTap.targetKey === 'empty',
        });
      }
    };

    const onWindowPointerCancel = (ev: PointerEvent) => {
      if (activeTouchTapRef.current && ev.pointerId === activeTouchTapRef.current.pointerId) {
        activeTouchTapRef.current = null;
        prevTouchTapRef.current = null;
      }
    };

    window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
    window.addEventListener('pointerup', onWindowPointerUp, true);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp, true);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
    };
  }, [cancelAllPageDrags, openContextMenuForTarget]);

  // Track active pointers for continuous long-press crop selection & restore dual-touch tool override on lift
  useEffect(() => {
    const onTrackMove = (ev: PointerEvent) => {
      const lp = longPressSelectRef.current;
      if (lp && ev.pointerId === lp.pointerId) {
        lp.currentX = ev.clientX;
        lp.currentY = ev.clientY;
        const dist = Math.hypot(ev.clientX - lp.startX, ev.clientY - lp.startY);
        lp.maxMovePx = Math.max(lp.maxMovePx, dist);
        if (lp.maxMovePx > getLongPressMaxMovePx(lp.pointerType)) {
          clearLongPressSelect();
        }
      }
      if (ev.pointerType !== 'touch') return;
      const tracked = activeTouchPointersRef.current.get(ev.pointerId);
      if (tracked) {
        tracked.currentX = ev.clientX;
        tracked.currentY = ev.clientY;
      }
    };
    const onTrackEnd = (ev: PointerEvent) => {
      const lp = longPressSelectRef.current;
      if (lp && ev.pointerId === lp.pointerId) {
        clearLongPressSelect();
      }
      if (ev.pointerType !== 'touch') return;
      if (activeTouchPointersRef.current.delete(ev.pointerId)) {
        if (activeTouchPointersRef.current.size === 0) {
          setIsDualTouchOverrideState(false);
        }
      }
    };
    const onTrackBlur = () => {
      clearLongPressSelect();
      if (activeTouchPointersRef.current.size > 0) {
        activeTouchPointersRef.current.clear();
        setIsDualTouchOverrideState(false);
      }
    };

    window.addEventListener('pointermove', onTrackMove, { passive: true, capture: true });
    window.addEventListener('pointerup', onTrackEnd, { capture: true });
    window.addEventListener('pointercancel', onTrackEnd, { capture: true });
    window.addEventListener('blur', onTrackBlur);
    return () => {
      clearLongPressSelect();
      window.removeEventListener('pointermove', onTrackMove, { capture: true });
      window.removeEventListener('pointerup', onTrackEnd, { capture: true });
      window.removeEventListener('pointercancel', onTrackEnd, { capture: true });
      window.removeEventListener('blur', onTrackBlur);
    };
  }, [clearLongPressSelect]);

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const recentTouchAgeMs =
      lastTouchTimeRef.current > 0 ? Date.now() - lastTouchTimeRef.current : undefined;
    if (
      !shouldAllowViewportContextMenu({
        devicePreview,
        pointerType: lastPointerTypeRef.current,
        recentTouchAgeMs,
      })
    ) {
      return;
    }

    openContextMenuForTarget(e.target as HTMLElement | null, e.clientX, e.clientY);
  };

  const cropTools: { id: CropTool; label: string; icon: React.ReactNode }[] = [
    { id: 'select', label: t(lang, 'toolSelect'), icon: <MousePointer className="w-3.5 h-3.5" /> },
    { id: 'pan', label: t(lang, 'toolPan'), icon: <Hand className="w-3.5 h-3.5" /> },
    { id: 'rect', label: t(lang, 'toolRect'), icon: <Square className="w-3.5 h-3.5" /> },
    { id: 'freeform', label: t(lang, 'toolFreeform'), icon: <Lasso className="w-3.5 h-3.5" /> },
    { id: 'polygon', label: t(lang, 'toolPolygon'), icon: <Pentagon className="w-3.5 h-3.5" /> },
    { id: 'circle', label: t(lang, 'toolCircle'), icon: <Circle className="w-3.5 h-3.5" /> },
    { id: 'ellipse', label: t(lang, 'toolEllipse'), icon: <RectangleHorizontal className="w-3.5 h-3.5" /> },
    { id: 'aspect', label: t(lang, 'toolAspect'), icon: <Ratio className="w-3.5 h-3.5" /> },
    { id: 'fixed', label: t(lang, 'toolFixed'), icon: <Ruler className="w-3.5 h-3.5" /> },
  ];

  const cropsByPage = useMemo(() => {
    const map = new Map<number, CropRegion[]>();
    for (const c of crops) {
      const list = map.get(c.pageNumber);
      if (list) list.push(c);
      else map.set(c.pageNumber, [c]);
    }
    return map;
  }, [crops]);

  const pagesToRender = useMemo(
    () =>
      viewMode === 'single'
        ? [currentPage]
        : Array.from({ length: pageCount }, (_, i) => i + 1),
    [viewMode, currentPage, pageCount]
  );

  return (
    <div
      ref={scrollContainerRef}
      data-testid="pdf-viewport-scroll"
      data-active-tool={activeTool}
      data-gesture-state={gestureState}
      data-pan-active={isPanActiveState ? 'true' : 'false'}
      data-autoscroll-active={isAutoScrollingState ? 'true' : 'false'}
      data-dual-touch-override={isDualTouchOverrideState ? 'true' : 'false'}
      onContextMenu={handleContextMenu}
      onPointerDownCapture={(e) => {
        clearLongPressSelect();
        lastPointerTypeRef.current = e.pointerType;
        if (e.pointerType === 'touch' || e.pointerType === 'pen') {
          lastTouchTimeRef.current = Date.now();
        }

        const targetEl = e.target as HTMLElement | null;
        if (menuRef.current && targetEl && menuRef.current.contains(targetEl)) {
          return;
        }
        const onControl = Boolean(
          targetEl?.closest?.('[data-testid="edit-points-bar"], button, input, select, textarea, a')
        );

        const pageEl = targetEl?.closest?.('[data-page-number]') as HTMLElement | null;
        const pageNumRaw = pageEl ? Number(pageEl.getAttribute('data-page-number')) : NaN;
        const pageNumber = Number.isInteger(pageNumRaw) ? pageNumRaw : null;
        const cropEl = targetEl?.closest?.('[data-crop-id]') as HTMLElement | null;

        const armContinuousCropSelect = (resolvedCropId: string | null) => {
          if (
            e.button !== 0 ||
            onControl ||
            contextMenuRef.current ||
            isMultiTouchActiveRef.current ||
            pageNumber === null ||
            !resolvedCropId ||
            selectedCropIdSetRef.current.has(resolvedCropId) ||
            (e.pointerType !== 'touch' && activeToolRef.current === 'polygon')
          ) {
            return;
          }
          const pointerId = e.pointerId;
          const pointerType = e.pointerType;
          const startX = e.clientX;
          const startY = e.clientY;
          const startTime = Date.now();
          const timerId = window.setTimeout(() => {
            const lp = longPressSelectRef.current;
            if (!lp || lp.pointerId !== pointerId) return;
            longPressSelectRef.current = null;
            const ok = shouldTriggerLongPressShapeSelect({
              cropId: lp.cropId,
              isAlreadySelected: selectedCropIdSetRef.current.has(lp.cropId),
              onControl: false,
              hasContextMenu: Boolean(contextMenuRef.current),
              isMultiTouchActive: isMultiTouchActiveRef.current,
              activeTouchCount: activeTouchPointersRef.current.size,
              pointerType: lp.pointerType,
              button: lp.button,
              movedDistPx: lp.maxMovePx,
              elapsedMs: Date.now() - lp.startTime,
            });
            if (!ok) return;

            if (panStateRef.current?.pointerId === lp.pointerId) {
              panCleanupRef.current?.();
            }
            activeTouchTapRef.current = null;
            prevTouchTapRef.current = null;
            pagePromoteFnsRef.current.get(lp.pageNumber)?.({
              pointerId: lp.pointerId,
              pointerType: lp.pointerType,
              cropId: lp.cropId,
              handle: null,
              editKind: null,
              editVertexIndex: null,
              startX: lp.currentX,
              startY: lp.currentY,
              currentX: lp.currentX,
              currentY: lp.currentY,
            });
          }, LONG_PRESS_SHAPE_SELECT_MS);

          longPressSelectRef.current = {
            pointerId,
            pointerType,
            button: e.button,
            pageNumber,
            cropId: resolvedCropId,
            startTime,
            startX,
            startY,
            currentX: startX,
            currentY: startY,
            maxMovePx: 0,
            timerId,
          };
        };

        if (e.pointerType !== 'touch') {
          armContinuousCropSelect(cropEl?.getAttribute('data-crop-id') ?? null);
          return;
        }

        const handleAttr = targetEl?.closest?.('[data-handle]')?.getAttribute('data-handle') as
          | ResizeHandle
          | null
          | undefined;
        const editCpEl = targetEl?.closest?.('[data-edit-cp]') as HTMLElement | null;
        const editVertexEl = targetEl?.closest?.('[data-edit-vertex]') as HTMLElement | null;
        const editSegEl = targetEl?.closest?.('[data-edit-segment]') as HTMLElement | null;

        let editKind: 'vertex' | 'cp' | 'segment' | null = null;
        let editVertexIndex: number | null = null;
        let editCpWhich: 'cpIn' | 'cpOut' | undefined;
        let cropId: string | null = cropEl?.getAttribute('data-crop-id') ?? null;

        if (editCpEl) {
          editKind = 'cp';
          const vRaw = Number(editCpEl.getAttribute('data-edit-vertex-index'));
          editVertexIndex = Number.isInteger(vRaw) ? vRaw : null;
          editCpWhich = editCpEl.getAttribute('data-edit-cp') === 'in' ? 'cpIn' : 'cpOut';
          cropId =
            cropId ??
            editCpEl.closest?.('[data-edit-points-layer]')?.getAttribute('data-edit-points-layer') ??
            null;
        } else if (editVertexEl) {
          editKind = 'vertex';
          const vRaw = Number(editVertexEl.getAttribute('data-edit-vertex'));
          editVertexIndex = Number.isInteger(vRaw) ? vRaw : null;
          cropId = cropId ?? editVertexEl.getAttribute('data-edit-crop-id');
        } else if (editSegEl) {
          editKind = 'segment';
          const sRaw = Number(editSegEl.getAttribute('data-edit-segment'));
          editVertexIndex = Number.isInteger(sRaw) ? sRaw : null;
          cropId = cropId ?? editSegEl.getAttribute('data-edit-crop-id');
        }

        const currentInfo = {
          pointerId: e.pointerId,
          pageNumber,
          startX: e.clientX,
          startY: e.clientY,
          currentX: e.clientX,
          currentY: e.clientY,
          cropId,
          handle: handleAttr ?? null,
          editKind,
          editVertexIndex,
          editCpWhich,
          onControl,
        };
        activeTouchPointersRef.current.set(e.pointerId, currentInfo);

        // Two-finger override across ALL tools: automatically execute simultaneous Select/Edit + Workspace Pan without altering toolbar selection
        if (activeTouchPointersRef.current.size === 2 && !onControl) {
          const allTracked = Array.from(activeTouchPointersRef.current.values());
          const p1 = allTracked[0];
          const p2 = currentInfo;

          if (p1 && !p1.onControl) {
            activeTouchTapRef.current = null;
            prevTouchTapRef.current = null;

            const shapeInteraction = activeShapeInteractionRef.current;
            const p1IsShapeActive = shapeInteraction?.pointerId === p1.pointerId;
            const p1MovedDist = Math.hypot(p1.currentX - p1.startX, p1.currentY - p1.startY);

            const finger1: DualTouchFingerInfo = {
              pointerId: p1.pointerId,
              cropId: p1.cropId,
              hasHandle: Boolean(p1.handle),
              hasEditTarget: Boolean(p1.editKind && p1.editVertexIndex !== null),
              isAlreadyShapeDragging: Boolean(
                p1IsShapeActive && shapeInteraction?.state !== 'cropping'
              ),
              isAlreadyDrawingOverThreshold: Boolean(
                p1IsShapeActive && shapeInteraction?.state === 'cropping' && p1MovedDist >= 18
              ),
            };
            const finger2: DualTouchFingerInfo = {
              pointerId: p2.pointerId,
              cropId: p2.cropId,
              hasHandle: Boolean(p2.handle),
              hasEditTarget: Boolean(p2.editKind && p2.editVertexIndex !== null),
            };

            const roles = resolveDualTouchGestureRoles({
              activeTool: activeToolRef.current,
              finger1,
              finger2,
            });
            setIsDualTouchOverrideState(roles.dualTouchOverride);

            if (roles.mode === 'shape-and-pan') {
              if (roles.shouldPromoteShapeFinger && p1.pageNumber !== null) {
                if (panStateRef.current?.pointerId === p1.pointerId) {
                  panCleanupRef.current?.();
                }
                pagePromoteFnsRef.current.get(p1.pageNumber)?.({
                  pointerId: p1.pointerId,
                  cropId: p1.cropId,
                  handle: p1.handle,
                  editKind: p1.editKind,
                  editVertexIndex: p1.editVertexIndex,
                  editCpWhich: p1.editCpWhich,
                  startX: p1.startX,
                  startY: p1.startY,
                  currentX: p1.currentX,
                  currentY: p1.currentY,
                });
              }
              if (!panStateRef.current || panStateRef.current.pointerId !== p2.pointerId) {
                e.stopPropagation();
                e.preventDefault();
                startPanAtPoint({
                  pointerId: p2.pointerId,
                  clientX: p2.startX,
                  clientY: p2.startY,
                  pointerType: 'touch',
                  isSimultaneousWithShape: true,
                });
              }
              return;
            }

            if (roles.mode === 'pan-and-shape') {
              if (panStateRef.current?.pointerId === p1.pointerId) {
                upgradePanToSimultaneous();
              } else {
                pageCancelFnsRef.current.forEach((fn) => fn());
                startPanAtPoint({
                  pointerId: p1.pointerId,
                  clientX: p1.startX,
                  clientY: p1.startY,
                  currentX: p1.currentX,
                  currentY: p1.currentY,
                  pointerType: 'touch',
                  isSimultaneousWithShape: true,
                });
              }
              if (p2.pageNumber !== null) {
                e.stopPropagation();
                e.preventDefault();
                pagePromoteFnsRef.current.get(p2.pageNumber)?.({
                  pointerId: p2.pointerId,
                  cropId: p2.cropId,
                  handle: p2.handle,
                  editKind: p2.editKind,
                  editVertexIndex: p2.editVertexIndex,
                  editCpWhich: p2.editCpWhich,
                  startX: p2.startX,
                  startY: p2.startY,
                  currentX: p2.currentX,
                  currentY: p2.currentY,
                });
              }
              return;
            }

            // Both fingers on empty space (<18px moved): cancel any tiny accidental draft and let 2-finger pinch/pan/undo proceed
            e.stopPropagation();
            e.preventDefault();
            pageCancelFnsRef.current.forEach((fn) => fn());
            return;
          }
        }

        // If Finger 1 is already actively manipulating a shape, route additional finger to simultaneous workspace panning
        if (
          activeShapeInteractionRef.current &&
          activeShapeInteractionRef.current.pointerId !== e.pointerId &&
          !panStateRef.current &&
          !onControl
        ) {
          e.stopPropagation();
          e.preventDefault();
          activeTouchTapRef.current = null;
          prevTouchTapRef.current = null;
          handleStartPan(e, undefined, { isSimultaneousWithShape: true });
          return;
        }

        // Single-finger tap tracking for Double-Tap Context Menu (only when context menu is closed and not starting a drag on a handle/control)
        if (
          !activeShapeInteractionRef.current &&
          !contextMenuRef.current &&
          !onControl &&
          !isMultiTouchActiveRef.current &&
          !targetEl?.closest?.('[data-handle], [data-edit-cp]')
        ) {
          let targetKey = 'empty';
          let tapCropId: string | null = null;
          if (editVertexEl) {
            tapCropId = editVertexEl.getAttribute('data-edit-crop-id');
            targetKey = `edit-v:${tapCropId}:${editVertexEl.getAttribute('data-edit-vertex')}`;
          } else if (editSegEl) {
            tapCropId = editSegEl.getAttribute('data-edit-crop-id');
            targetKey = `edit-s:${tapCropId}:${editSegEl.getAttribute('data-edit-segment')}`;
          } else if (cropEl) {
            tapCropId = cropEl.getAttribute('data-crop-id');
            targetKey = `crop:${tapCropId}`;
          }
          const onPolygonDraft = Boolean(targetEl?.closest?.('svg[data-polygon-draft="true"]'));
          activeTouchTapRef.current = {
            pointerId: e.pointerId,
            downTime: Date.now(),
            clientX: e.clientX,
            clientY: e.clientY,
            targetKey,
            cropId: tapCropId,
            targetEl,
            onPolygonDraft,
            maxMovePx: 0,
          };
          armContinuousCropSelect(cropId);
        } else {
          activeTouchTapRef.current = null;
          if (activeTouchPointersRef.current.size === 1) {
            armContinuousCropSelect(cropId);
          }
        }
      }}
      onPointerDown={(e) => {
        const isMobileOrTablet = devicePreview === 'mobile' || devicePreview === 'tablet';
        if (
          e.button === 0 &&
          e.pointerType !== 'touch' &&
          isMobileOrTablet &&
          (activeTool === 'select' || activeTool === 'pan') &&
          (e.target === scrollContainerRef.current || e.target === zoomStageRef.current)
        ) {
          e.preventDefault();
          handleStartPan(e, () => onSelectCrop(null));
        }
      }}
      style={{
        direction: 'ltr',
        touchAction: isShapeActiveState || isDualTouchOverrideState ? 'none' : 'pan-x pan-y',
        WebkitTouchCallout: 'none',
        WebkitUserSelect: 'none',
      }}
      className="flex-1 overflow-auto overscroll-contain will-change-scroll bg-slate-200 dark:bg-slate-950 relative select-none"
    >
      {/* Floating PowerPoint-style Edit Points Bar (pinned inside viewport below app toolbars) */}
      {editingPointsCrop && editingPointsPageDims && (() => {
        const verts = cropToEditVertices(editingPointsCrop);
        const safeVIdx = Math.min(verts.length - 1, Math.max(0, selectedVertexIndex ?? 0));
        const activeVertex = verts[safeVIdx];
        const nextVertex = verts[(safeVIdx + 1) % verts.length];
        const outgoingCurved = activeVertex && nextVertex ? isSegmentCurved(activeVertex, nextVertex) : false;

        return (
          <div className="sticky top-2.5 left-0 z-40 h-0 w-full overflow-visible flex justify-center pointer-events-none px-2">
            <div
              dir={lang === 'ar' ? 'rtl' : 'ltr'}
              data-testid="edit-points-bar"
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto h-fit max-w-full flex flex-wrap items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-sky-300 dark:border-sky-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur shadow-xl text-xs"
            >
              <div className="inline-flex items-center gap-1.5 pe-2 border-e border-slate-200 dark:border-slate-700 font-semibold text-sky-700 dark:text-sky-300">
                <Spline className="w-3.5 h-3.5 shrink-0" />
                <span>{t(lang, 'editPoints')}</span>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  ({verts.length})
                </span>
              </div>

              <button
                type="button"
                data-testid="edit-points-add-btn"
                onClick={() => {
                  const { vertices: inserted, insertedIndex } = insertVertexOnSegment(
                    verts,
                    safeVIdx,
                    0.5,
                    editingPointsPageDims.widthPt,
                    editingPointsPageDims.heightPt
                  );
                  handleCommitEditedVertices(editingPointsCrop, inserted);
                  setSelectedVertexIndex(insertedIndex);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t(lang, 'addPoint')}</span>
              </button>

              <button
                type="button"
                data-testid="edit-points-delete-btn"
                disabled={verts.length <= 3}
                onClick={() => {
                  const updated = deleteVertex(verts, safeVIdx);
                  if (!updated) return;
                  handleCommitEditedVertices(editingPointsCrop, updated);
                  setSelectedVertexIndex(Math.min(safeVIdx, updated.length - 1));
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-35 disabled:pointer-events-none font-medium"
              >
                <Minus className="w-3.5 h-3.5" />
                <span>{t(lang, 'deletePoint')}</span>
              </button>

              <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 hidden sm:block" />

              {(['corner', 'smooth', 'symmetric'] as EditPointCornerType[]).map((mode) => {
                const labelKey =
                  mode === 'corner' ? 'cornerPoint' : mode === 'smooth' ? 'smoothPoint' : 'symmetricPoint';
                const isModeActive = activeVertex?.type === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`edit-points-type-${mode}`}
                    onClick={() => {
                      const updated = setVertexType(
                        verts,
                        safeVIdx,
                        mode,
                        editingPointsPageDims.widthPt,
                        editingPointsPageDims.heightPt
                      );
                      handleCommitEditedVertices(editingPointsCrop, updated);
                    }}
                    className={`px-2 py-1 rounded-md font-medium transition-colors ${
                      isModeActive
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {t(lang, labelKey)}
                  </button>
                );
              })}

              <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 hidden sm:block" />

              <button
                type="button"
                data-testid="edit-points-seg-straight"
                onClick={() => {
                  const updated = setSegmentType(
                    verts,
                    safeVIdx,
                    false,
                    editingPointsPageDims.widthPt,
                    editingPointsPageDims.heightPt
                  );
                  handleCommitEditedVertices(editingPointsCrop, updated);
                }}
                className={`px-2 py-1 rounded-md font-medium transition-colors ${
                  !outgoingCurved
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {t(lang, 'straightSegment')}
              </button>

              <button
                type="button"
                data-testid="edit-points-seg-curved"
                onClick={() => {
                  const updated = setSegmentType(
                    verts,
                    safeVIdx,
                    true,
                    editingPointsPageDims.widthPt,
                    editingPointsPageDims.heightPt
                  );
                  handleCommitEditedVertices(editingPointsCrop, updated);
                }}
                className={`px-2 py-1 rounded-md font-medium transition-colors ${
                  outgoingCurved
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {t(lang, 'curvedSegment')}
              </button>

              <button
                type="button"
                data-testid="edit-points-done-btn"
                onClick={() => {
                  setEditingPointsCropId(null);
                  setSelectedVertexIndex(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{t(lang, 'exitEditPoints')}</span>
              </button>
            </div>
          </div>
        );
      })()}

      <div
        ref={zoomStageRef}
        className="w-max min-w-full p-2.5 sm:p-6 flex flex-col items-center gap-4 sm:gap-6"
      >
        {pagesToRender.map((p) => (
          <PageSurface
            key={p}
            lang={lang}
            pdfDoc={pdfDoc}
            devicePreview={devicePreview}
            scrollContainerRef={scrollContainerRef}
            pageNumber={p}
            pageCount={pageCount}
            initialDims={pageDimsMap?.[p]}
            zoom={zoom}
            displayRotation={rotations[p] || 0}
            viewMode={viewMode}
            activeTool={activeTool}
            settings={settings}
            pageCrops={cropsByPage.get(p) ?? EMPTY_CROPS}
            selectedCropId={selectedCropId}
            selectedCropIds={selectedCropIds}
            highlightedCropId={highlightedCropId}
            editingPointsCropId={editingPointsCropId}
            selectedVertexIndex={selectedVertexIndex}
            proposedRect={
              proposedAutoCrop && proposedAutoCrop.pageNumber === p ? proposedAutoCrop.rect : null
            }
            isMultiTouchActiveRef={isMultiTouchActiveRef}
            isSimultaneousPanActiveRef={simultaneousPanActiveRef}
            registerCancelDrags={registerCancelDrags}
            registerSyncDrag={registerSyncDrag}
            registerPromoteTouchShape={registerPromoteTouchShape}
            onShapeInteractionChange={handleShapeInteractionChange}
            onAutoScrollStateChange={handleAutoScrollStateChange}
            onSelectCrop={onSelectCrop}
            onToggleSelectCrop={onToggleSelectCrop}
            onSelectVertexIndex={setSelectedVertexIndex}
            onCommitEditedVertices={handleCommitEditedVertices}
            onCreateCrop={onCreateCrop}
            onUpdateCropGeometry={onUpdateCropGeometry}
            onBatchUpdateCropsGeometry={onBatchUpdateCropsGeometry}
            onAcceptAutoProposal={onAcceptAutoProposal}
            onDiscardAutoProposal={onDiscardAutoProposal}
            onPageDimensionsLoaded={onPageDimensionsLoaded}
            registerPageRef={registerPageRef}
            onStartPan={handleStartPan}
          />
        ))}
      </div>

      {/* Zero-rerender Live Pinch Zoom Badge */}
      <div
        ref={pinchBadgeRef}
        style={{ display: 'none' }}
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        className="fixed bottom-20 left-1/2 -translate-x-1/2 z-40 pointer-events-none px-3 py-1.5 rounded-lg bg-slate-900/85 dark:bg-slate-800/95 text-white text-xs font-mono font-semibold shadow-lg backdrop-blur"
      />

      {/* Transient Touch Gesture Feedback */}
      {gestureFeedback && (
        <div
          dir={lang === 'ar' ? 'rtl' : 'ltr'}
          data-testid="touch-gesture-feedback"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-40 pointer-events-none px-3 py-1.5 rounded-lg bg-slate-900/85 dark:bg-slate-800/95 text-white text-xs font-mono font-semibold shadow-lg backdrop-blur"
        >
          {gestureFeedback}
        </div>
      )}

      {/* Right-Click Viewport Context Menu */}
      {contextMenu && (
        <div
          ref={menuRef}
          dir={lang === 'ar' ? 'rtl' : 'ltr'}
          role="menu"
          aria-label={lang === 'ar' ? 'أدوات المعاينة والقص' : 'Preview & Crop Tools'}
          style={{ left: `${contextMenu.left}px`, top: `${contextMenu.top}px`, touchAction: 'manipulation' }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className={`fixed z-50 ${
            contextMenu.editTarget ? 'w-[244px]' : 'w-[372px]'
          } max-w-[calc(100vw-16px)] max-h-[85dvh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur shadow-2xl p-2.5 space-y-2 text-xs select-none`}
        >
          {contextMenu.editTarget && editingPointsCrop && editingPointsPageDims ? (
            (() => {
              const target = contextMenu.editTarget;
              const verts = cropToEditVertices(editingPointsCrop);
              const wPt = editingPointsPageDims.widthPt;
              const hPt = editingPointsPageDims.heightPt;
              const segIndex = target.kind === 'vertex' ? target.vertexIndex : target.segmentIndex;
              const v0 = verts[segIndex % verts.length];
              const v1 = verts[(segIndex + 1) % verts.length];
              const segCurved = v0 && v1 ? isSegmentCurved(v0, v1) : false;

              if (target.kind === 'vertex') {
                const v = verts[target.vertexIndex] || verts[0];
                return (
                  <div className="space-y-1">
                    <div className="px-2 py-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
                      <Spline className="w-3.5 h-3.5" />
                      <span>
                        {t(lang, 'editPoints')} · #{target.vertexIndex + 1}
                      </span>
                    </div>

                    <button
                      type="button"
                      role="menuitem"
                      data-testid="context-menu-add-point-btn"
                      onClick={() => {
                        const { vertices: inserted, insertedIndex } = insertVertexOnSegment(
                          verts,
                          target.vertexIndex,
                          0.5,
                          wPt,
                          hPt
                        );
                        handleCommitEditedVertices(editingPointsCrop, inserted);
                        setSelectedVertexIndex(insertedIndex);
                        setContextMenu(null);
                      }}
                      className="w-full inline-flex items-center gap-2 px-2 py-1.5 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium text-start"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>{t(lang, 'addPoint')}</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      data-testid="context-menu-delete-point-btn"
                      disabled={verts.length <= 3}
                      onClick={() => {
                        const updated = deleteVertex(verts, target.vertexIndex);
                        if (updated) {
                          handleCommitEditedVertices(editingPointsCrop, updated);
                          setSelectedVertexIndex(Math.min(target.vertexIndex, updated.length - 1));
                        }
                        setContextMenu(null);
                      }}
                      className="w-full inline-flex items-center gap-2 px-2 py-1.5 rounded-md text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-35 disabled:pointer-events-none font-medium text-start"
                    >
                      <Minus className="w-3.5 h-3.5 shrink-0" />
                      <span>{t(lang, 'deletePoint')}</span>
                    </button>

                    <div className="h-px bg-slate-200 dark:bg-slate-800 my-1" />

                    {(['corner', 'smooth', 'symmetric'] as EditPointCornerType[]).map((mode) => {
                      const labelKey =
                        mode === 'corner'
                          ? 'cornerPoint'
                          : mode === 'smooth'
                          ? 'smoothPoint'
                          : 'symmetricPoint';
                      const activeMode = v?.type === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          role="menuitem"
                          data-testid={`context-menu-vertex-${mode}-btn`}
                          onClick={() => {
                            const updated = setVertexType(
                              verts,
                              target.vertexIndex,
                              mode,
                              wPt,
                              hPt
                            );
                            handleCommitEditedVertices(editingPointsCrop, updated);
                            setSelectedVertexIndex(target.vertexIndex);
                            setContextMenu(null);
                          }}
                          className={`w-full inline-flex items-center justify-between gap-2 px-2 py-1.5 rounded-md font-medium text-start ${
                            activeMode
                              ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span>{t(lang, labelKey)}</span>
                          {activeMode && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}

                    <div className="h-px bg-slate-200 dark:bg-slate-800 my-1" />

                    <button
                      type="button"
                      role="menuitem"
                      data-testid="context-menu-seg-straight-btn"
                      onClick={() => {
                        const updated = setSegmentType(verts, segIndex, false, wPt, hPt);
                        handleCommitEditedVertices(editingPointsCrop, updated);
                        setContextMenu(null);
                      }}
                      className={`w-full inline-flex items-center justify-between gap-2 px-2 py-1.5 rounded-md font-medium text-start ${
                        !segCurved
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{t(lang, 'straightSegment')}</span>
                      {!segCurved && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      data-testid="context-menu-seg-curved-btn"
                      onClick={() => {
                        const updated = setSegmentType(verts, segIndex, true, wPt, hPt);
                        handleCommitEditedVertices(editingPointsCrop, updated);
                        setContextMenu(null);
                      }}
                      className={`w-full inline-flex items-center justify-between gap-2 px-2 py-1.5 rounded-md font-medium text-start ${
                        segCurved
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{t(lang, 'curvedSegment')}</span>
                      {segCurved && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>

                    <div className="h-px bg-slate-200 dark:bg-slate-800 my-1" />

                    <button
                      type="button"
                      role="menuitem"
                      data-testid="context-menu-exit-edit-points-btn"
                      onClick={() => {
                        setEditingPointsCropId(null);
                        setSelectedVertexIndex(null);
                        setContextMenu(null);
                      }}
                      className="w-full inline-flex items-center gap-2 px-2 py-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 font-semibold text-start"
                    >
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>{t(lang, 'exitEditPoints')}</span>
                    </button>
                  </div>
                );
              }

              return (
                <div className="space-y-1">
                  <div className="px-2 py-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
                    <Spline className="w-3.5 h-3.5" />
                    <span>{t(lang, 'editPoints')}</span>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    data-testid="context-menu-add-point-btn"
                    onClick={() => {
                      const { vertices: inserted, insertedIndex } = insertVertexOnSegment(
                        verts,
                        target.segmentIndex,
                        target.t,
                        wPt,
                        hPt
                      );
                      handleCommitEditedVertices(editingPointsCrop, inserted);
                      setSelectedVertexIndex(insertedIndex);
                      setContextMenu(null);
                    }}
                    className="w-full inline-flex items-center gap-2 px-2 py-1.5 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium text-start"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>{t(lang, 'addPoint')}</span>
                  </button>

                  <div className="h-px bg-slate-200 dark:bg-slate-800 my-1" />

                  <button
                    type="button"
                    role="menuitem"
                    data-testid="context-menu-seg-straight-btn"
                    onClick={() => {
                      const updated = setSegmentType(
                        verts,
                        target.segmentIndex,
                        false,
                        wPt,
                        hPt
                      );
                      handleCommitEditedVertices(editingPointsCrop, updated);
                      setSelectedVertexIndex(target.segmentIndex);
                      setContextMenu(null);
                    }}
                    className={`w-full inline-flex items-center justify-between gap-2 px-2 py-1.5 rounded-md font-medium text-start ${
                      !segCurved
                        ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>{t(lang, 'straightSegment')}</span>
                    {!segCurved && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    data-testid="context-menu-seg-curved-btn"
                    onClick={() => {
                      const updated = setSegmentType(
                        verts,
                        target.segmentIndex,
                        true,
                        wPt,
                        hPt
                      );
                      handleCommitEditedVertices(editingPointsCrop, updated);
                      setSelectedVertexIndex(target.segmentIndex);
                      setContextMenu(null);
                    }}
                    className={`w-full inline-flex items-center justify-between gap-2 px-2 py-1.5 rounded-md font-medium text-start ${
                      segCurved
                        ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>{t(lang, 'curvedSegment')}</span>
                    {segCurved && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>

                  <div className="h-px bg-slate-200 dark:bg-slate-800 my-1" />

                  <button
                    type="button"
                    role="menuitem"
                    data-testid="context-menu-exit-edit-points-btn"
                    onClick={() => {
                      setEditingPointsCropId(null);
                      setSelectedVertexIndex(null);
                      setContextMenu(null);
                    }}
                    className="w-full inline-flex items-center gap-2 px-2 py-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 font-semibold text-start"
                  >
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>{t(lang, 'exitEditPoints')}</span>
                  </button>
                </div>
              );
            })()
          ) : (
            <>
              {/* Section 1: All 9 Crop Tools */}
              <div className="grid grid-cols-3 gap-1">
                {cropTools.map((tool) => {
                  const active = activeTool === tool.id;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onSelectTool(tool.id);
                        setContextMenu(null);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md font-medium transition-colors text-start ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="shrink-0">{tool.icon}</span>
                      <span className="truncate">{tool.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="h-px bg-slate-200 dark:bg-slate-800" />

              {/* Section 1b: Edit Points, Duplicate Crop & Precision Guides/Locks */}
              <div className="grid grid-cols-2 gap-1">
                {(() => {
                  const targetCropIdForEdit =
                    contextMenu.targetCropId ?? selectedCropId ?? selectedCropIds[0] ?? null;
                  const isAlreadyEditing =
                    Boolean(targetCropIdForEdit) && editingPointsCropId === targetCropIdForEdit;
                  return (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="context-menu-edit-points-btn"
                      disabled={!targetCropIdForEdit}
                      onClick={() => {
                        if (!targetCropIdForEdit) return;
                        if (isAlreadyEditing) {
                          setEditingPointsCropId(null);
                          setSelectedVertexIndex(null);
                        } else {
                          onSelectTool('select');
                          onSelectCrop(targetCropIdForEdit);
                          setEditingPointsCropId(targetCropIdForEdit);
                          setSelectedVertexIndex(0);
                        }
                        setContextMenu(null);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md font-medium transition-colors text-start disabled:opacity-35 disabled:pointer-events-none ${
                        isAlreadyEditing
                          ? 'bg-sky-600 text-white'
                          : 'text-sky-700 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/60'
                      }`}
                    >
                      <Spline className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {isAlreadyEditing ? t(lang, 'exitEditPoints') : t(lang, 'editPoints')}
                      </span>
                    </button>
                  );
                })()}

                <button
                  type="button"
                  role="menuitem"
                  disabled={!selectedCropId && selectedCropIds.length === 0}
                  onClick={() => {
                    onDuplicateSelectedCrop();
                    setContextMenu(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none font-medium text-start"
                >
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t(lang, 'duplicateCrop')}</span>
                </button>

            <button
              type="button"
              role="menuitem"
              aria-pressed={settings.showGuides}
              onClick={() => {
                onUpdateSettings({ showGuides: !settings.showGuides });
                setContextMenu(null);
              }}
              className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md font-medium transition-colors text-start ${
                settings.showGuides
                  ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Grid className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t(lang, 'guides')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              aria-pressed={settings.showCenterCrosshair}
              onClick={() => {
                onUpdateSettings({ showCenterCrosshair: !settings.showCenterCrosshair });
                setContextMenu(null);
              }}
              className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md font-medium transition-colors text-start ${
                settings.showCenterCrosshair
                  ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t(lang, 'centerCrosshair')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              aria-pressed={settings.lockAspectRatio}
              onClick={() => {
                onUpdateSettings({ lockAspectRatio: !settings.lockAspectRatio });
                setContextMenu(null);
              }}
              className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md font-medium transition-colors text-start ${
                settings.lockAspectRatio
                  ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {settings.lockAspectRatio ? (
                <Lock className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Unlock className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="truncate">{t(lang, 'lockAspect')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={!selectedCropId && selectedCropIds.length === 0}
              onClick={() => {
                onDeleteSelectedCrop();
                setContextMenu(null);
              }}
              data-testid="context-menu-delete-selected-btn"
              className="col-span-2 mode-lg:hidden inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md border border-red-200 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/40 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/70 disabled:opacity-35 disabled:pointer-events-none font-medium"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t(lang, 'deleteSelectedShapes')}</span>
            </button>
          </div>

          <div className="h-px bg-slate-200 dark:bg-slate-800" />

          {/* Section 2: Zoom & Page Fit Controls */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                role="menuitem"
                onClick={() => onZoomChange(Math.max(0.2, +(zoom - 0.25).toFixed(2)))}
                title={t(lang, 'zoomOut')}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ZoomOut className="w-3.5 h-3.5" />
                <span>{t(lang, 'zoomOut')}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => setMenuZoomOpen((v) => !v)}
                className="px-2.5 py-1.5 font-mono tabular-nums rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 min-w-[56px] text-center"
              >
                {Math.round(zoom * 100)}%
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => onZoomChange(Math.min(6, +(zoom + 0.25).toFixed(2)))}
                title={t(lang, 'zoomIn')}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ZoomIn className="w-3.5 h-3.5" />
                <span>{t(lang, 'zoomIn')}</span>
              </button>
            </div>

            {menuZoomOpen && (
              <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                {[0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((z) => (
                  <button
                    key={z}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onZoomChange(z);
                      setContextMenu(null);
                    }}
                    className={`px-1.5 py-1 font-mono tabular-nums rounded text-center ${
                      Math.abs(zoom - z) < 0.01
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                    }`}
                  >
                    {Math.round(z * 100)}%
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onFitPage();
                  setContextMenu(null);
                }}
                className="px-2 py-1.5 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-start"
              >
                {t(lang, 'fitPage')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onFitWidth();
                  setContextMenu(null);
                }}
                className="px-2 py-1.5 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-start"
              >
                {t(lang, 'fitWidth')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onZoomChange(1);
                  setContextMenu(null);
                }}
                className="px-2 py-1.5 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-start"
              >
                {t(lang, 'actualSize')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onResetView();
                  setContextMenu(null);
                }}
                className="px-2 py-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-start"
              >
                {t(lang, 'resetView')}
              </button>
            </div>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleViewMode();
                setContextMenu(null);
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
            >
              {viewMode === 'single' ? <FileText className="w-3.5 h-3.5" /> : <ScrollText className="w-3.5 h-3.5" />}
              <span>{viewMode === 'single' ? t(lang, 'singlePage') : t(lang, 'continuousScroll')}</span>
            </button>
          </div>

          <div className="h-px bg-slate-200 dark:bg-slate-800" />

          {/* Section 3: Workspace Panels & Toolbars Visibility */}
          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleThumbnails();
                setContextMenu(null);
              }}
              className={`inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-md font-medium transition-colors ${
                showThumbnails
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <PanelLeft className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t(lang, 'thumbnails')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleResults();
                setContextMenu(null);
              }}
              className={`inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-md font-medium transition-colors ${
                showResults
                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Table2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{showResults ? t(lang, 'hideResults') : t(lang, 'showResults')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleToolbars();
                setContextMenu(null);
              }}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
            >
              {toolbarsHidden ? (
                <PanelTopOpen className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
              ) : (
                <PanelTopClose className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="truncate">{toolbarsHidden ? t(lang, 'showToolbars') : t(lang, 'hideToolbars')}</span>
            </button>
          </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
