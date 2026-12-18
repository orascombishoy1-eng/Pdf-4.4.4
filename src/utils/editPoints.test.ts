import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeVerticesBoundingBox,
  cropToEditVertices,
  deleteVertex,
  dragSegmentCurve,
  evaluateCubicBezier,
  findClosestSegmentHit,
  getSegmentControlPoints,
  insertVertexOnSegment,
  moveControlHandle,
  moveVertex,
  scaleVerticesIntoRect,
  setSegmentType,
  setVertexType,
  verticesToSvgPath,
} from './editPoints';
import { CropRegion } from '../types/crop';

const baseCrop: CropRegion = {
  id: 'c1',
  pageNumber: 1,
  indexOnPage: 1,
  name: 'Crop 1',
  shape: 'rect',
  rect: { x: 100, y: 100, width: 200, height: 100 },
  dpi: 300,
  format: 'png',
  jpegQuality: 0.92,
  transparentBackground: true,
  outputWidthPx: 833,
  outputHeightPx: 417,
  estimatedBytes: 1000,
  status: 'ready',
  createdAt: 1,
  updatedAt: 1,
};

test('cropToEditVertices converts rect to 4 corner vertices and ellipse to 4 symmetric Bezier nodes', () => {
  const rectVerts = cropToEditVertices(baseCrop);
  assert.equal(rectVerts.length, 4);
  assert.deepEqual(rectVerts[0], { x: 100, y: 100, cpIn: null, cpOut: null, type: 'corner' });
  assert.deepEqual(rectVerts[2], { x: 300, y: 200, cpIn: null, cpOut: null, type: 'corner' });

  const ellipseVerts = cropToEditVertices({ ...baseCrop, shape: 'ellipse' });
  assert.equal(ellipseVerts.length, 4);
  assert.equal(ellipseVerts[0].type, 'symmetric');
  assert.ok(ellipseVerts[0].cpIn && ellipseVerts[0].cpOut);

  const bbox = computeVerticesBoundingBox(ellipseVerts);
  assert.ok(Math.abs(bbox.x - 100) < 0.01);
  assert.ok(Math.abs(bbox.y - 100) < 0.01);
  assert.ok(Math.abs(bbox.width - 200) < 0.01);
  assert.ok(Math.abs(bbox.height - 100) < 0.01);
});

test('moveVertex translates vertex and its attached Bezier handles while clamping to page', () => {
  const verts = cropToEditVertices({ ...baseCrop, shape: 'ellipse' });
  const top = verts[0];
  const moved = moveVertex(verts, 0, { x: top.x + 25, y: top.y - 15 }, 595, 842);
  assert.equal(moved[0].x, top.x + 25);
  assert.equal(moved[0].y, top.y - 15);
  assert.ok(Math.abs(moved[0].cpOut!.x - (top.cpOut!.x + 25)) < 0.001);
  assert.ok(Math.abs(moved[0].cpOut!.y - (top.cpOut!.y - 15)) < 0.001);
});

test('moveControlHandle enforces corner, smooth, and symmetric constraints', () => {
  const verts = cropToEditVertices({ ...baseCrop, shape: 'ellipse' });
  // Symmetric: moving cpOut mirrors cpIn with equal length
  const symMoved = moveControlHandle(verts, 0, 'cpOut', { x: 260, y: 80 }, 595, 842);
  assert.ok(Math.abs(symMoved[0].cpIn!.x - (200 - 60)) < 0.001);
  assert.ok(Math.abs(symMoved[0].cpIn!.y - (100 + 20)) < 0.001);

  // Smooth: collinear opposite direction, keeps original cpIn length
  const smoothVerts = setVertexType(verts, 0, 'smooth', 595, 842);
  const origInLen = Math.hypot(smoothVerts[0].cpIn!.x - smoothVerts[0].x, smoothVerts[0].cpIn!.y - smoothVerts[0].y);
  const smoothMoved = moveControlHandle(smoothVerts, 0, 'cpOut', { x: 280, y: 140 }, 595, 842);
  const newInLen = Math.hypot(smoothMoved[0].cpIn!.x - smoothMoved[0].x, smoothMoved[0].cpIn!.y - smoothMoved[0].y);
  assert.ok(Math.abs(newInLen - origInLen) < 0.01);

  // Corner: moving cpOut leaves cpIn unchanged
  const cornerVerts = setVertexType(verts, 0, 'corner', 595, 842);
  const beforeIn = { ...cornerVerts[0].cpIn! };
  const cornerMoved = moveControlHandle(cornerVerts, 0, 'cpOut', { x: 290, y: 170 }, 595, 842);
  assert.deepEqual(cornerMoved[0].cpIn, beforeIn);
});

test('insertVertexOnSegment preserves cubic Bezier curve via De Casteljau and deleteVertex enforces min 3 points', () => {
  const ellipseVerts = cropToEditVertices({ ...baseCrop, shape: 'ellipse' });
  const { p0, c1, c2, p1 } = getSegmentControlPoints(ellipseVerts[0], ellipseVerts[1]);
  const expectedPtAtHalf = evaluateCubicBezier(p0, c1, c2, p1, 0.5);

  const { vertices: splitVerts, insertedIndex } = insertVertexOnSegment(ellipseVerts, 0, 0.5, 595, 842);
  assert.equal(splitVerts.length, 5);
  assert.equal(insertedIndex, 1);
  assert.ok(Math.abs(splitVerts[1].x - expectedPtAtHalf.x) < 0.01);
  assert.ok(Math.abs(splitVerts[1].y - expectedPtAtHalf.y) < 0.01);

  const deleted = deleteVertex(splitVerts, 1);
  assert.ok(deleted && deleted.length === 4);

  // Rect has 4 vertices -> deleting 1 leaves 3; deleting again returns null
  const rectVerts = cropToEditVertices(baseCrop);
  const threeVerts = deleteVertex(rectVerts, 0);
  assert.ok(threeVerts && threeVerts.length === 3);
  assert.equal(deleteVertex(threeVerts, 0), null);
});

test('setSegmentType, dragSegmentCurve, computeVerticesBoundingBox, scaleVerticesIntoRect, and SVG path work accurately', () => {
  const rectVerts = cropToEditVertices(baseCrop);
  const curved = setSegmentType(rectVerts, 0, true, 595, 842);
  assert.ok(curved[0].cpOut && curved[1].cpIn);

  const bent = dragSegmentCurve(rectVerts, 0, 0.5, { x: 0, y: -40 }, 595, 842);
  const bbox = computeVerticesBoundingBox(bent);
  assert.ok(bbox.y < 100, 'Bulging upward curve expands top bounding box past anchor Y=100');

  const path = verticesToSvgPath(bent);
  assert.ok(path.startsWith('M ') && path.includes(' C ') && path.endsWith(' Z'));

  const hit = findClosestSegmentHit(rectVerts, { x: 200, y: 101 });
  assert.ok(hit && hit.segmentIndex === 0 && hit.distance <= 2);

  const scaled = scaleVerticesIntoRect(bent, bbox, { x: 50, y: 50, width: bbox.width / 2, height: bbox.height / 2 });
  const scaledBox = computeVerticesBoundingBox(scaled);
  assert.ok(Math.abs(scaledBox.x - 50) < 0.05);
  assert.ok(Math.abs(scaledBox.width - bbox.width / 2) < 0.05);
});
