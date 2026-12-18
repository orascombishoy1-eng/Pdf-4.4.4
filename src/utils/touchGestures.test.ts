import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accumulateAutoScrollStep,
  computeAutoScrollDelta,
  computePinchPreviewTransform,
  computePinchZoom,
  computeScrollAwareDelta,
  computeZoomScrollOffset,
  detectMultiFingerSwipeDirection,
  evaluateDoubleTapSequence,
  getLongPressMaxMovePx,
  getTouchDistance,
  getTouchMidpoint,
  isDoubleTapMatch,
  LONG_PRESS_SHAPE_SELECT_MS,
  resolveDualTouchGestureRoles,
  resolveSurfacePointerAction,
  shouldAllowViewportContextMenu,
  shouldTriggerLongPressShapeSelect,
  TouchTapCandidate,
} from './touchGestures';

test('getTouchDistance and getTouchMidpoint compute exact two-finger geometry', () => {
  const p1 = { x: 100, y: 200 };
  const p2 = { x: 160, y: 280 };
  assert.equal(getTouchDistance(p1, p2), 100);
  assert.deepEqual(getTouchMidpoint(p1, p2), { x: 130, y: 240 });
});

test('computePinchZoom scales smoothly on spread and pinch and clamps to bounds', () => {
  // Spread fingers 100 -> 150 scales 1.0x to 1.5x
  assert.equal(computePinchZoom(1, 100, 150), 1.5);
  // Pinch fingers 200 -> 100 scales 1.5x to 0.75x
  assert.equal(computePinchZoom(1.5, 200, 100), 0.75);
  // Clamps to min and max zoom
  assert.equal(computePinchZoom(1, 200, 10, 0.25, 4), 0.25);
  assert.equal(computePinchZoom(2, 50, 500, 0.25, 4), 4);
});

test('computeZoomScrollOffset keeps pinch midpoint anchored', () => {
  // At scrollTop=100, finger at y=200 (content coord = 300 at 1x) -> at 2x content coord = 600 -> scrollTop = 400
  assert.equal(computeZoomScrollOffset(100, 200, 1, 2), 400);
  // Zooming out clamps at 0
  assert.equal(computeZoomScrollOffset(10, 50, 2, 0.5), 0);
});

test('computePinchPreviewTransform keeps anchor point locked under fingers during scale and pan', () => {
  // Within deadzone (<= 4px), scaleRatio stays 1 while pan offset tracks finger movement
  const panOnly = computePinchPreviewTransform({
    startZoom: 1,
    startDist: 100,
    currentDist: 103,
    startMidX: 200,
    startMidY: 300,
    currentMidX: 225,
    currentMidY: 280,
    anchorStageX: 150,
    anchorStageY: 250,
  });
  assert.equal(panOnly.scaleRatio, 1);
  assert.equal(panOnly.tx, 25);
  assert.equal(panOnly.ty, -20);

  // Beyond deadzone: dist 100 -> 204 (effective 200 => 2x) with midpoint pan (+10, -10)
  const zoomed = computePinchPreviewTransform({
    startZoom: 1,
    startDist: 100,
    currentDist: 204,
    startMidX: 200,
    startMidY: 300,
    currentMidX: 210,
    currentMidY: 290,
    anchorStageX: 150,
    anchorStageY: 250,
  });
  assert.equal(zoomed.rawZoom, 2);
  assert.equal(zoomed.scaleRatio, 2);
  // Screen pos of anchor: tx + 150 * 2 = (10 - 150) + 300 = 160 (shifted by +10 from initial 150)
  assert.equal(zoomed.tx, -140);
  assert.equal(zoomed.ty, -260);
});

test('isDoubleTapMatch detects rapid nearby taps and rejects slow/far taps', () => {
  const first = { time: 1000, x: 200, y: 300 };
  assert.equal(isDoubleTapMatch(first, { time: 1180, x: 210, y: 308 }), true);
  assert.equal(isDoubleTapMatch(first, { time: 1500, x: 205, y: 302 }), false);
  assert.equal(isDoubleTapMatch(first, { time: 1150, x: 260, y: 300 }), false);
  assert.equal(isDoubleTapMatch(first, { time: 1005, x: 200, y: 300 }), false);
  assert.equal(isDoubleTapMatch(null, { time: 1200, x: 200, y: 300 }), false);
});

test('evaluateDoubleTapSequence enforces duration, gap, distance, drag, long-press, and same-target rules', () => {
  const tap1: TouchTapCandidate = {
    startTime: 1000,
    endTime: 1090,
    x: 150,
    y: 220,
    movedDist: 2,
    targetKey: 'crop:c1',
    cropId: 'c1',
  };

  // First tap stores candidate without matching
  const r1 = evaluateDoubleTapSequence(null, tap1);
  assert.equal(r1.matched, false);
  assert.equal(r1.reason, 'first-tap');
  assert.deepEqual(r1.nextPrevTap, tap1);

  // Second rapid tap on same crop within 20px and 350ms -> matches and resets nextPrevTap
  const r2 = evaluateDoubleTapSequence(r1.nextPrevTap, {
    startTime: 1200,
    endTime: 1280,
    x: 162,
    y: 228,
    movedDist: 3,
    targetKey: 'crop:c1',
    cropId: 'c1',
  });
  assert.equal(r2.matched, true);
  assert.equal(r2.reason, 'matched');
  assert.equal(r2.nextPrevTap, null);

  // Third tap starts fresh (never opens menu twice)
  const r3 = evaluateDoubleTapSequence(r2.nextPrevTap, {
    startTime: 1350,
    endTime: 1410,
    x: 160,
    y: 225,
    movedDist: 1,
    targetKey: 'crop:c1',
    cropId: 'c1',
  });
  assert.equal(r3.matched, false);
  assert.equal(r3.reason, 'first-tap');

  // Touch & hold (>250ms) never triggers menu and resets pending tap
  const rHold = evaluateDoubleTapSequence(tap1, {
    startTime: 1150,
    endTime: 1700,
    x: 150,
    y: 220,
    movedDist: 1,
    targetKey: 'crop:c1',
    cropId: 'c1',
  });
  assert.equal(rHold.matched, false);
  assert.equal(rHold.reason, 'held-too-long');
  assert.equal(rHold.nextPrevTap, null);

  // Dragging (>12px move) rejects and resets
  const rDrag = evaluateDoubleTapSequence(tap1, {
    startTime: 1150,
    endTime: 1240,
    x: 150,
    y: 220,
    movedDist: 25,
    targetKey: 'crop:c1',
    cropId: 'c1',
  });
  assert.equal(rDrag.matched, false);
  assert.equal(rDrag.reason, 'dragged');
  assert.equal(rDrag.nextPrevTap, null);

  // Two taps on different shapes do not match
  const rDiff = evaluateDoubleTapSequence(tap1, {
    startTime: 1180,
    endTime: 1250,
    x: 154,
    y: 222,
    movedDist: 2,
    targetKey: 'crop:c2',
    cropId: 'c2',
  });
  assert.equal(rDiff.matched, false);
  assert.equal(rDiff.reason, 'different-target');

  // Two taps >20px apart do not match
  const rFar = evaluateDoubleTapSequence(tap1, {
    startTime: 1180,
    endTime: 1250,
    x: 185,
    y: 220,
    movedDist: 1,
    targetKey: 'crop:c1',
    cropId: 'c1',
  });
  assert.equal(rFar.matched, false);
  assert.equal(rFar.reason, 'too-far');

  // Two taps >350ms gap do not match
  const rSlow = evaluateDoubleTapSequence(tap1, {
    startTime: 1500,
    endTime: 1560,
    x: 152,
    y: 222,
    movedDist: 1,
    targetKey: 'crop:c1',
    cropId: 'c1',
  });
  assert.equal(rSlow.matched, false);
  assert.equal(rSlow.reason, 'gap-too-long');
});

test('detectMultiFingerSwipeDirection identifies horizontal swipes and ignores vertical drags', () => {
  assert.equal(detectMultiFingerSwipeDirection(90, 10), 'right');
  assert.equal(detectMultiFingerSwipeDirection(-85, -15), 'left');
  assert.equal(detectMultiFingerSwipeDirection(30, 5), null);
  assert.equal(detectMultiFingerSwipeDirection(70, 80), null);
});

test('computeAutoScrollDelta scrolls right and left near container edges and respects bounds', () => {
  const rect = { left: 0, right: 390, top: 100, bottom: 700 };

  // Center of container -> no scroll
  assert.deepEqual(
    computeAutoScrollDelta({
      clientX: 195,
      clientY: 400,
      containerRect: rect,
      scrollLeft: 100,
      scrollTop: 100,
      maxScrollLeft: 400,
      maxScrollTop: 400,
      dtMs: 16,
    }),
    { dx: 0, dy: 0 }
  );

  // Near right edge -> positive dx
  const rightStep = computeAutoScrollDelta({
    clientX: 380,
    clientY: 400,
    containerRect: rect,
    scrollLeft: 100,
    scrollTop: 100,
    maxScrollLeft: 400,
    maxScrollTop: 400,
    dtMs: 16,
  });
  assert.ok(rightStep.dx > 0);
  assert.equal(rightStep.dy, 0);

  // At maxScrollLeft -> clamped to 0
  assert.deepEqual(
    computeAutoScrollDelta({
      clientX: 385,
      clientY: 400,
      containerRect: rect,
      scrollLeft: 400,
      scrollTop: 100,
      maxScrollLeft: 400,
      maxScrollTop: 400,
      dtMs: 16,
    }),
    { dx: 0, dy: 0 }
  );

  // Near left edge -> negative dx
  const leftStep = computeAutoScrollDelta({
    clientX: 10,
    clientY: 400,
    containerRect: rect,
    scrollLeft: 100,
    scrollTop: 100,
    maxScrollLeft: 400,
    maxScrollTop: 400,
    dtMs: 16,
  });
  assert.ok(leftStep.dx < 0);
  assert.equal(leftStep.dy, 0);

  // At scrollLeft 0 -> clamped to 0
  assert.deepEqual(
    computeAutoScrollDelta({
      clientX: 5,
      clientY: 400,
      containerRect: rect,
      scrollLeft: 0,
      scrollTop: 100,
      maxScrollLeft: 400,
      maxScrollTop: 400,
      dtMs: 16,
    }),
    { dx: 0, dy: 0 }
  );
});

test('computeScrollAwareDelta keeps dragged corner locked to finger as page auto-scrolls', () => {
  const delta = computeScrollAwareDelta({
    startClientX: 340,
    startClientY: 300,
    currentClientX: 375,
    currentClientY: 300,
    startScrollLeft: 0,
    startScrollTop: 50,
    currentScrollLeft: 120,
    currentScrollTop: 50,
  });
  assert.deepEqual(delta, { dx: 155, dy: 0 });
});

test('accumulateAutoScrollStep preserves fractional scroll deltas across frames', () => {
  const s1 = accumulateAutoScrollStep(0, 0, 0.7, -0.4);
  assert.equal(s1.applyX, 0);
  assert.equal(s1.applyY, 0);
  const s2 = accumulateAutoScrollStep(s1.nextRemainderX, s1.nextRemainderY, 0.7, -0.7);
  assert.equal(s2.applyX, 1);
  assert.equal(s2.applyY, -1);
  assert.ok(Math.abs(s2.nextRemainderX - 0.4) < 1e-6);
  assert.ok(Math.abs(s2.nextRemainderY - (-0.1)) < 1e-6);
});

test('shouldAllowViewportContextMenu blocks mobile, tablet, and touch while allowing PC mouse', () => {
  assert.equal(shouldAllowViewportContextMenu({ devicePreview: 'mobile', pointerType: 'mouse' }), false);
  assert.equal(shouldAllowViewportContextMenu({ devicePreview: 'tablet', pointerType: 'mouse' }), false);
  assert.equal(shouldAllowViewportContextMenu({ devicePreview: 'pc', pointerType: 'touch' }), false);
  assert.equal(
    shouldAllowViewportContextMenu({ devicePreview: 'pc', pointerType: 'mouse', recentTouchAgeMs: 400 }),
    false
  );
  assert.equal(
    shouldAllowViewportContextMenu({ devicePreview: 'pc', pointerType: 'mouse', recentTouchAgeMs: 5000 }),
    true
  );
});

test('resolveSurfacePointerAction allows simultaneous shape selection/resize and page panning in mobile & tablet', () => {
  // Mobile & Tablet in select tool: shapes select/move, handles resize, empty space pans on drag / clears on tap
  assert.equal(
    resolveSurfacePointerAction({ devicePreview: 'mobile', activeTool: 'select', targetKind: 'empty' }),
    'pan-or-tap-clear'
  );
  assert.equal(
    resolveSurfacePointerAction({ devicePreview: 'tablet', activeTool: 'select', targetKind: 'unselected-body' }),
    'select-and-move'
  );
  assert.equal(
    resolveSurfacePointerAction({ devicePreview: 'mobile', activeTool: 'select', targetKind: 'handle' }),
    'resize-handle'
  );

  // Mobile & Tablet in pan tool: unselected shapes select on tap or pan on drag, selected shapes move, handles resize
  assert.equal(
    resolveSurfacePointerAction({ devicePreview: 'mobile', activeTool: 'pan', targetKind: 'unselected-body' }),
    'pan-or-tap-select'
  );
  assert.equal(
    resolveSurfacePointerAction({ devicePreview: 'tablet', activeTool: 'pan', targetKind: 'selected-body' }),
    'move-crop'
  );
  assert.equal(
    resolveSurfacePointerAction({ devicePreview: 'mobile', activeTool: 'pan', targetKind: 'handle' }),
    'resize-handle'
  );
  assert.equal(
    resolveSurfacePointerAction({ devicePreview: 'tablet', activeTool: 'pan', targetKind: 'empty' }),
    'pan-or-tap-clear'
  );

  // PC mouse keeps classic select vs pan separation, while PC touch gets combined behavior
  assert.equal(
    resolveSurfacePointerAction({ devicePreview: 'pc', activeTool: 'select', targetKind: 'empty', pointerType: 'mouse' }),
    'clear-select'
  );
  assert.equal(
    resolveSurfacePointerAction({ devicePreview: 'pc', activeTool: 'pan', targetKind: 'unselected-body', pointerType: 'mouse' }),
    'pan'
  );
  assert.equal(
    resolveSurfacePointerAction({ devicePreview: 'pc', activeTool: 'pan', targetKind: 'unselected-body', pointerType: 'touch' }),
    'pan-or-tap-select'
  );
});

test('resolveDualTouchGestureRoles temporarily enables simultaneous Select/Edit + Pan across any active tool', () => {
  // 1. User has 'rect' tool active: Finger 1 touches unselected crop, Finger 2 touches workspace -> Finger 1 promoted to select+move crop, Finger 2 pans
  assert.deepEqual(
    resolveDualTouchGestureRoles({
      activeTool: 'rect',
      finger1: { pointerId: 101, cropId: 'c1', hasHandle: false, hasEditTarget: false, isAlreadyShapeDragging: false },
      finger2: { pointerId: 102, cropId: null, hasHandle: false, hasEditTarget: false },
    }),
    {
      mode: 'shape-and-pan',
      shapePointerId: 101,
      panPointerId: 102,
      dualTouchOverride: true,
      shouldPromoteShapeFinger: true,
    }
  );

  // 2. User has 'pan' tool active: Finger 1 touches empty space (pan), Finger 2 touches crop -> Finger 1 pans, Finger 2 promoted to select+edit crop
  assert.deepEqual(
    resolveDualTouchGestureRoles({
      activeTool: 'pan',
      finger1: { pointerId: 201, cropId: null, hasHandle: false, hasEditTarget: false, isAlreadyShapeDragging: false },
      finger2: { pointerId: 202, cropId: 'c2', hasHandle: true, hasEditTarget: false },
    }),
    {
      mode: 'pan-and-shape',
      shapePointerId: 202,
      panPointerId: 201,
      dualTouchOverride: true,
      shouldPromoteShapeFinger: true,
    }
  );

  // 3. User is already dragging a shape in 'select' mode: no redundant re-promote
  assert.deepEqual(
    resolveDualTouchGestureRoles({
      activeTool: 'select',
      finger1: { pointerId: 301, cropId: 'c1', hasHandle: true, hasEditTarget: false, isAlreadyShapeDragging: true },
      finger2: { pointerId: 302, cropId: null, hasHandle: false, hasEditTarget: false },
    }),
    {
      mode: 'shape-and-pan',
      shapePointerId: 301,
      panPointerId: 302,
      dualTouchOverride: true,
      shouldPromoteShapeFinger: false,
    }
  );

  // 4. Both fingers touch empty space while in 'polygon' mode -> temporary 2-finger pan/pinch without stray polygon vertices
  assert.deepEqual(
    resolveDualTouchGestureRoles({
      activeTool: 'polygon',
      finger1: { pointerId: 401, cropId: null, hasHandle: false, hasEditTarget: false, isAlreadyDrawingOverThreshold: false },
      finger2: { pointerId: 402, cropId: null, hasHandle: false, hasEditTarget: false },
    }),
    {
      mode: 'pinch-or-two-finger-pan',
      shapePointerId: null,
      panPointerId: null,
      dualTouchOverride: true,
      shouldPromoteShapeFinger: false,
    }
  );
});

test('shouldTriggerLongPressShapeSelect selects unselected crop immediately on continuous hold without dragging', () => {
  assert.equal(getLongPressMaxMovePx('touch'), 12);
  assert.equal(getLongPressMaxMovePx('mouse'), 6);

  // Touch hold past threshold on unselected crop -> selects immediately
  assert.equal(
    shouldTriggerLongPressShapeSelect({
      cropId: 'c1',
      isAlreadySelected: false,
      onControl: false,
      hasContextMenu: false,
      isMultiTouchActive: false,
      activeTouchCount: 1,
      pointerType: 'touch',
      button: 0,
      movedDistPx: 4,
      elapsedMs: LONG_PRESS_SHAPE_SELECT_MS,
    }),
    true
  );

  // Mouse continuous hold still -> selects immediately
  assert.equal(
    shouldTriggerLongPressShapeSelect({
      cropId: 'c1',
      isAlreadySelected: false,
      onControl: false,
      hasContextMenu: false,
      isMultiTouchActive: false,
      activeTouchCount: 0,
      pointerType: 'mouse',
      button: 0,
      movedDistPx: 2,
      elapsedMs: LONG_PRESS_SHAPE_SELECT_MS + 20,
    }),
    true
  );

  // Moving past drag tolerance cancels long-press selection (so normal draw/pan proceeds)
  assert.equal(
    shouldTriggerLongPressShapeSelect({
      cropId: 'c1',
      isAlreadySelected: false,
      onControl: false,
      hasContextMenu: false,
      isMultiTouchActive: false,
      activeTouchCount: 1,
      pointerType: 'touch',
      button: 0,
      movedDistPx: 18,
      elapsedMs: LONG_PRESS_SHAPE_SELECT_MS + 50,
    }),
    false
  );

  // Right-click, empty space, already selected, or multi-touch -> false
  assert.equal(
    shouldTriggerLongPressShapeSelect({
      cropId: null,
      isAlreadySelected: false,
      onControl: false,
      hasContextMenu: false,
      isMultiTouchActive: false,
      activeTouchCount: 1,
      pointerType: 'touch',
      button: 0,
      movedDistPx: 0,
      elapsedMs: 400,
    }),
    false
  );
  assert.equal(
    shouldTriggerLongPressShapeSelect({
      cropId: 'c1',
      isAlreadySelected: true,
      onControl: false,
      hasContextMenu: false,
      isMultiTouchActive: false,
      activeTouchCount: 1,
      pointerType: 'touch',
      button: 0,
      movedDistPx: 0,
      elapsedMs: 400,
    }),
    false
  );
  assert.equal(
    shouldTriggerLongPressShapeSelect({
      cropId: 'c1',
      isAlreadySelected: false,
      onControl: false,
      hasContextMenu: false,
      isMultiTouchActive: false,
      activeTouchCount: 0,
      pointerType: 'mouse',
      button: 2,
      movedDistPx: 0,
      elapsedMs: 400,
    }),
    false
  );
});




