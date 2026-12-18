export interface TouchPoint {
  x: number;
  y: number;
}

export interface TapRecord {
  time: number;
  x: number;
  y: number;
}

export function getTouchDistance(p1: TouchPoint, p2: TouchPoint): number {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}

export function getTouchMidpoint(p1: TouchPoint, p2: TouchPoint): TouchPoint {
  return {
    x: (p1.x + p2.x) / 2,
    y: (p1.y + p2.y) / 2,
  };
}

export function computePinchZoom(
  startZoom: number,
  startDist: number,
  currentDist: number,
  minZoom = 0.25,
  maxZoom = 4
): number {
  if (startDist <= 0 || currentDist <= 0) return startZoom;
  const raw = startZoom * (currentDist / startDist);
  const clamped = Math.min(maxZoom, Math.max(minZoom, raw));
  return Math.round(clamped * 100) / 100;
}

/**
 * Computes the adjusted scroll position so the point at `viewportCoord` (relative to scroll container)
 * stays anchored under the user's fingers as zoom changes from `oldZoom` to `newZoom`.
 */
export function computeZoomScrollOffset(
  scrollPos: number,
  viewportCoord: number,
  oldZoom: number,
  newZoom: number
): number {
  if (oldZoom <= 0 || newZoom <= 0) return scrollPos;
  const ratio = newZoom / oldZoom;
  return Math.max(0, (scrollPos + viewportCoord) * ratio - viewportCoord);
}

export type GestureActivityState =
  | 'idle'
  | 'selecting'
  | 'dragging'
  | 'resizing'
  | 'cropping'
  | 'panning'
  | 'auto-scrolling';

export interface TouchTapCandidate {
  startTime: number;
  endTime: number;
  x: number;
  y: number;
  movedDist: number;
  targetKey: string;
  cropId: string | null;
}

export interface DoubleTapEvalOptions {
  maxTapDurationMs?: number;
  maxInterTapGapMs?: number;
  maxTapDistancePx?: number;
  maxTapMovePx?: number;
}

export interface DoubleTapEvalResult {
  matched: boolean;
  nextPrevTap: TouchTapCandidate | null;
  reason: 'matched' | 'first-tap' | 'held-too-long' | 'dragged' | 'gap-too-long' | 'too-far' | 'different-target';
}

export function isDoubleTapMatch(
  prevTap: TapRecord | null,
  nextTap: TapRecord,
  maxDelayMs = 350,
  maxDistPx = 20
): boolean {
  if (!prevTap) return false;
  const dt = nextTap.time - prevTap.time;
  if (dt < 10 || dt > maxDelayMs) return false;
  const dist = Math.hypot(nextTap.x - prevTap.x, nextTap.y - prevTap.y);
  return dist <= maxDistPx;
}

/**
 * Strictly distinguishes valid single-tap, double-tap, long-press (touch & hold),
 * drag, and cross-element taps on touch devices.
 */
export function evaluateDoubleTapSequence(
  prevTap: TouchTapCandidate | null,
  currentTap: TouchTapCandidate,
  options: DoubleTapEvalOptions = {}
): DoubleTapEvalResult {
  const {
    maxTapDurationMs = 250,
    maxInterTapGapMs = 350,
    maxTapDistancePx = 20,
    maxTapMovePx = 12,
  } = options;

  const tapDuration = currentTap.endTime - currentTap.startTime;
  if (currentTap.movedDist > maxTapMovePx) {
    return { matched: false, nextPrevTap: null, reason: 'dragged' };
  }
  if (tapDuration > maxTapDurationMs) {
    return { matched: false, nextPrevTap: null, reason: 'held-too-long' };
  }

  if (!prevTap) {
    return { matched: false, nextPrevTap: currentTap, reason: 'first-tap' };
  }

  const gap = currentTap.startTime - prevTap.endTime;
  if (gap < 0 || gap > maxInterTapGapMs) {
    return { matched: false, nextPrevTap: currentTap, reason: 'gap-too-long' };
  }

  if (prevTap.targetKey !== currentTap.targetKey) {
    return { matched: false, nextPrevTap: currentTap, reason: 'different-target' };
  }

  const dist = Math.hypot(currentTap.x - prevTap.x, currentTap.y - prevTap.y);
  if (dist > maxTapDistancePx) {
    return { matched: false, nextPrevTap: currentTap, reason: 'too-far' };
  }

  return { matched: true, nextPrevTap: null, reason: 'matched' };
}

export function detectMultiFingerSwipeDirection(
  dx: number,
  dy: number,
  thresholdPx = 65
): 'left' | 'right' | null {
  if (Math.abs(dx) < thresholdPx) return null;
  if (Math.abs(dx) < Math.abs(dy) * 1.4) return null;
  return dx > 0 ? 'right' : 'left';
}

export interface PinchPreviewTransform {
  rawZoom: number;
  scaleRatio: number;
  tx: number;
  ty: number;
}

/**
 * Computes a continuous GPU transform (translate3d + scale with transform-origin 0 0)
 * anchored at the initial finger midpoint so the page and crop overlays scale together
 * as one layer without React/canvas reflow jitter during pinch-to-zoom.
 */
export function computePinchPreviewTransform(params: {
  startZoom: number;
  startDist: number;
  currentDist: number;
  startMidX: number;
  startMidY: number;
  currentMidX: number;
  currentMidY: number;
  anchorStageX: number;
  anchorStageY: number;
  deadzonePx?: number;
  minZoom?: number;
  maxZoom?: number;
}): PinchPreviewTransform {
  const {
    startZoom,
    startDist,
    currentDist,
    startMidX,
    startMidY,
    currentMidX,
    currentMidY,
    anchorStageX,
    anchorStageY,
    deadzonePx = 4,
    minZoom = 0.25,
    maxZoom = 4,
  } = params;

  if (startDist <= 0 || currentDist <= 0 || startZoom <= 0) {
    return { rawZoom: startZoom, scaleRatio: 1, tx: 0, ty: 0 };
  }

  const delta = currentDist - startDist;
  let effectiveDist = startDist;
  if (Math.abs(delta) > deadzonePx) {
    effectiveDist =
      delta > 0
        ? currentDist - deadzonePx
        : Math.max(10, currentDist + deadzonePx);
  }

  const rawUnclamped = startZoom * (effectiveDist / startDist);
  const rawZoom = Math.min(maxZoom, Math.max(minZoom, rawUnclamped));
  const scaleRatio = rawZoom / startZoom;

  const tx = currentMidX - startMidX + anchorStageX * (1 - scaleRatio);
  const ty = currentMidY - startMidY + anchorStageY * (1 - scaleRatio);

  return { rawZoom, scaleRatio, tx, ty };
}

export interface AutoScrollParams {
  clientX: number;
  clientY: number;
  containerRect: { left: number; right: number; top: number; bottom: number };
  scrollLeft: number;
  scrollTop: number;
  maxScrollLeft: number;
  maxScrollTop: number;
  dtMs: number;
  edgeThresholdPx?: number;
  minSpeedPxPerSec?: number;
  maxSpeedPxPerSec?: number;
}

/**
 * Computes horizontal and vertical scroll increments when a dragged pointer enters
 * the edge auto-scroll zone of the PDF scroll container.
 */
export function computeAutoScrollDelta(params: AutoScrollParams): { dx: number; dy: number } {
  const {
    clientX,
    clientY,
    containerRect,
    scrollLeft,
    scrollTop,
    maxScrollLeft,
    maxScrollTop,
    dtMs,
    edgeThresholdPx = 56,
    minSpeedPxPerSec = 180,
    maxSpeedPxPerSec = 620,
  } = params;

  const dtSec = Math.min(0.064, Math.max(0.004, dtMs / 1000));
  const edge = Math.max(8, edgeThresholdPx);

  let dx = 0;
  if (maxScrollLeft > 0) {
    if (clientX < containerRect.left + edge && scrollLeft > 0) {
      const ratio = Math.min(1, Math.max(0, (containerRect.left + edge - clientX) / edge));
      const speed = minSpeedPxPerSec + (maxSpeedPxPerSec - minSpeedPxPerSec) * ratio;
      dx = Math.max(-scrollLeft, -speed * dtSec);
    } else if (clientX > containerRect.right - edge && scrollLeft < maxScrollLeft) {
      const ratio = Math.min(1, Math.max(0, (clientX - (containerRect.right - edge)) / edge));
      const speed = minSpeedPxPerSec + (maxSpeedPxPerSec - minSpeedPxPerSec) * ratio;
      dx = Math.min(maxScrollLeft - scrollLeft, speed * dtSec);
    }
  }

  let dy = 0;
  if (maxScrollTop > 0) {
    if (clientY < containerRect.top + edge && scrollTop > 0) {
      const ratio = Math.min(1, Math.max(0, (containerRect.top + edge - clientY) / edge));
      const speed = minSpeedPxPerSec + (maxSpeedPxPerSec - minSpeedPxPerSec) * ratio;
      dy = Math.max(-scrollTop, -speed * dtSec);
    } else if (clientY > containerRect.bottom - edge && scrollTop < maxScrollTop) {
      const ratio = Math.min(1, Math.max(0, (clientY - (containerRect.bottom - edge)) / edge));
      const speed = minSpeedPxPerSec + (maxSpeedPxPerSec - minSpeedPxPerSec) * ratio;
      dy = Math.min(maxScrollTop - scrollTop, speed * dtSec);
    }
  }

  return { dx, dy };
}

/**
 * Accumulates fractional sub-pixel auto-scroll deltas so slow speeds and high-refresh
 * displays never stall against integer DOM scrollLeft/scrollTop rounding.
 */
export function accumulateAutoScrollStep(
  remainderX: number,
  remainderY: number,
  dx: number,
  dy: number
): { applyX: number; applyY: number; nextRemainderX: number; nextRemainderY: number } {
  const sumX = dx === 0 ? 0 : remainderX + dx;
  const sumY = dy === 0 ? 0 : remainderY + dy;
  const applyX = Math.trunc(sumX) || 0;
  const applyY = Math.trunc(sumY) || 0;
  return {
    applyX,
    applyY,
    nextRemainderX: (sumX - applyX) || 0,
    nextRemainderY: (sumY - applyY) || 0,
  };
}

/**
 * Computes pointer displacement relative to the page surface even while the
 * scroll container auto-scrolls or pans underneath a stationary held finger.
 */
export function computeScrollAwareDelta(params: {
  startClientX: number;
  startClientY: number;
  currentClientX: number;
  currentClientY: number;
  startScrollLeft: number;
  startScrollTop: number;
  currentScrollLeft: number;
  currentScrollTop: number;
}): { dx: number; dy: number } {
  return {
    dx:
      params.currentClientX -
      params.startClientX +
      (params.currentScrollLeft - params.startScrollLeft),
    dy:
      params.currentClientY -
      params.startClientY +
      (params.currentScrollTop - params.startScrollTop),
  };
}

/**
 * Suppresses native right-click / long-press `contextmenu` events triggered by touch/pen
 * or in mobile/tablet touch interactions (where double-tap opens the menu instead),
 * while preserving normal mouse right-click on desktop PC.
 */
export function shouldAllowViewportContextMenu(params: {
  devicePreview: 'mobile' | 'tablet' | 'pc';
  pointerType?: string | null;
  recentTouchAgeMs?: number;
}): boolean {
  if (params.pointerType === 'touch' || params.pointerType === 'pen') {
    return false;
  }
  if (
    typeof params.recentTouchAgeMs === 'number' &&
    params.recentTouchAgeMs >= 0 &&
    params.recentTouchAgeMs < 1500
  ) {
    return false;
  }
  if (params.devicePreview === 'mobile' || params.devicePreview === 'tablet') {
    return false;
  }
  return true;
}

export type SurfaceTargetKind = 'handle' | 'selected-body' | 'unselected-body' | 'empty';

export type SurfacePointerAction =
  | 'resize-handle'
  | 'move-crop'
  | 'select-and-move'
  | 'pan-or-tap-select'
  | 'pan-or-tap-clear'
  | 'clear-select'
  | 'pan'
  | 'draw';

/**
 * Resolves how pointerdown on the PDF surface behaves so mobile, tablet, and touch users
 * can select/resize/move crop shapes AND pan the page simultaneously in both select and pan tools.
 */
export function resolveSurfacePointerAction(params: {
  devicePreview: 'mobile' | 'tablet' | 'pc';
  activeTool: string;
  targetKind: SurfaceTargetKind;
  pointerType?: string | null;
  altKey?: boolean;
}): SurfacePointerAction {
  const {
    devicePreview,
    activeTool,
    targetKind,
    pointerType = null,
    altKey = false,
  } = params;
  const isTouchOrMobileOrTablet =
    devicePreview === 'mobile' || devicePreview === 'tablet' || pointerType === 'touch';

  if (targetKind === 'handle') {
    return 'resize-handle';
  }

  if (targetKind === 'selected-body') {
    if (activeTool === 'select' || altKey) return 'move-crop';
    if (activeTool === 'pan') {
      return isTouchOrMobileOrTablet ? 'move-crop' : 'pan';
    }
    return 'move-crop';
  }

  if (targetKind === 'unselected-body') {
    if (activeTool === 'select' || altKey) return 'select-and-move';
    if (activeTool === 'pan') {
      return isTouchOrMobileOrTablet ? 'pan-or-tap-select' : 'pan';
    }
    return 'draw';
  }

  // targetKind === 'empty'
  if (activeTool === 'pan') {
    return isTouchOrMobileOrTablet ? 'pan-or-tap-clear' : 'pan';
  }
  if (activeTool === 'select') {
    return isTouchOrMobileOrTablet ? 'pan-or-tap-clear' : 'clear-select';
  }
  return 'draw';
}

export interface DualTouchFingerInfo {
  pointerId: number;
  cropId: string | null;
  hasHandle: boolean;
  hasEditTarget: boolean;
  isAlreadyShapeDragging?: boolean;
  isAlreadyDrawingOverThreshold?: boolean;
}

export interface DualTouchGestureResolution {
  mode: 'shape-and-pan' | 'pan-and-shape' | 'pinch-or-two-finger-pan';
  shapePointerId: number | null;
  panPointerId: number | null;
  dualTouchOverride: boolean;
  shouldPromoteShapeFinger: boolean;
}

/**
 * Resolves two-finger touch gesture roles across ALL active tools (crop tools, select, or pan).
 * Placing two fingers temporarily overrides the selected tool into simultaneous
 * Select & Edit (shape selection/move/resize/edit-points) + Workspace Panning,
 * restoring the user's selected tool automatically when the fingers lift.
 */
export function resolveDualTouchGestureRoles(params: {
  activeTool: string;
  finger1: DualTouchFingerInfo;
  finger2: DualTouchFingerInfo;
}): DualTouchGestureResolution {
  const { activeTool, finger1, finger2 } = params;
  const f1HitsShape = Boolean(
    finger1.isAlreadyShapeDragging ||
      finger1.hasHandle ||
      finger1.hasEditTarget ||
      finger1.cropId !== null
  );
  const f2HitsShape = Boolean(
    finger2.hasHandle || finger2.hasEditTarget || finger2.cropId !== null
  );

  if (f1HitsShape) {
    return {
      mode: 'shape-and-pan',
      shapePointerId: finger1.pointerId,
      panPointerId: finger2.pointerId,
      dualTouchOverride: true,
      shouldPromoteShapeFinger: !finger1.isAlreadyShapeDragging,
    };
  }

  if (f2HitsShape) {
    return {
      mode: 'pan-and-shape',
      shapePointerId: finger2.pointerId,
      panPointerId: finger1.pointerId,
      dualTouchOverride: true,
      shouldPromoteShapeFinger: true,
    };
  }

  if (finger1.isAlreadyDrawingOverThreshold) {
    return {
      mode: 'shape-and-pan',
      shapePointerId: finger1.pointerId,
      panPointerId: finger2.pointerId,
      dualTouchOverride: false,
      shouldPromoteShapeFinger: false,
    };
  }

  return {
    mode: 'pinch-or-two-finger-pan',
    shapePointerId: null,
    panPointerId: null,
    dualTouchOverride: activeTool !== 'select',
    shouldPromoteShapeFinger: false,
  };
}

export const LONG_PRESS_SHAPE_SELECT_MS = 300;

export function getLongPressMaxMovePx(pointerType: string | null | undefined): number {
  return pointerType === 'touch' ? 12 : 6;
}

/**
 * Determines whether holding/pressing continuously on an unselected crop shape
 * should immediately select that crop shape across all tools (touch, pen, or mouse).
 */
export function shouldTriggerLongPressShapeSelect(params: {
  cropId: string | null;
  isAlreadySelected: boolean;
  onControl: boolean;
  hasContextMenu: boolean;
  isMultiTouchActive: boolean;
  activeTouchCount: number;
  pointerType: string | null;
  button: number;
  movedDistPx: number;
  elapsedMs: number;
  thresholdMs?: number;
}): boolean {
  const {
    cropId,
    isAlreadySelected,
    onControl,
    hasContextMenu,
    isMultiTouchActive,
    activeTouchCount,
    pointerType,
    button,
    movedDistPx,
    elapsedMs,
    thresholdMs = LONG_PRESS_SHAPE_SELECT_MS,
  } = params;

  if (!cropId || isAlreadySelected || onControl || hasContextMenu) return false;
  if (isMultiTouchActive || activeTouchCount > 1) return false;
  if (button !== 0) return false;
  if (elapsedMs < thresholdMs) return false;
  if (movedDistPx > getLongPressMaxMovePx(pointerType)) return false;

  return true;
}


