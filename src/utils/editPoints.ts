import {
  CropRegion,
  CropVertex,
  EditPointCornerType,
  PdfPoint,
  PdfRect,
} from '../types/crop';

const ELLIPSE_KAPPA = 0.5522847498;

function clampVal(v: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(v, min), max);
}

export function clampPtToBounds(
  pt: PdfPoint,
  pageWidthPt: number,
  pageHeightPt: number
): PdfPoint {
  return {
    x: clampVal(pt.x, 0, pageWidthPt),
    y: clampVal(pt.y, 0, pageHeightPt),
  };
}

export function cloneVertices(vertices: CropVertex[]): CropVertex[] {
  return vertices.map((v) => ({
    x: v.x,
    y: v.y,
    cpIn: v.cpIn ? { x: v.cpIn.x, y: v.cpIn.y } : null,
    cpOut: v.cpOut ? { x: v.cpOut.x, y: v.cpOut.y } : null,
    type: v.type || 'corner',
  }));
}

function perpendicularDist(pt: PdfPoint, a: PdfPoint, b: PdfPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-8) return Math.hypot(pt.x - a.x, pt.y - a.y);
  const cross = Math.abs((pt.x - a.x) * dy - (pt.y - a.y) * dx);
  return cross / Math.sqrt(lenSq);
}

/**
 * Ramer-Douglas-Peucker simplification for dense freehand strokes when entering Edit Points mode.
 */
export function simplifyPolygonPoints(points: PdfPoint[], epsilon = 1.4): PdfPoint[] {
  if (points.length <= 8) return points.map((p) => ({ x: p.x, y: p.y }));

  const rdp = (pts: PdfPoint[], start: number, end: number, eps: number, keep: boolean[]) => {
    let maxDist = 0;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const d = perpendicularDist(pts[i], pts[start], pts[end]);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (maxDist > eps && index !== -1) {
      keep[index] = true;
      rdp(pts, start, index, eps, keep);
      rdp(pts, index, end, eps, keep);
    }
  };

  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  rdp(points, 0, points.length - 1, epsilon, keep);
  const simplified = points.filter((_, idx) => keep[idx]).map((p) => ({ x: p.x, y: p.y }));
  return simplified.length >= 6 ? simplified : points.map((p) => ({ x: p.x, y: p.y }));
}

/**
 * Converts any CropRegion (rect, circle, ellipse, polygon, freeform) into editable PowerPoint-style Bezier vertices.
 */
export function cropToEditVertices(crop: CropRegion): CropVertex[] {
  if (crop.vertices && crop.vertices.length >= 3) {
    return cloneVertices(crop.vertices);
  }

  const { x, y, width, height } = crop.rect;
  if (crop.shape === 'circle' || crop.shape === 'ellipse') {
    const rx = width / 2;
    const ry = height / 2;
    const cx = x + rx;
    const cy = y + ry;
    const kx = rx * ELLIPSE_KAPPA;
    const ky = ry * ELLIPSE_KAPPA;
    return [
      {
        x: cx,
        y,
        cpIn: { x: cx - kx, y },
        cpOut: { x: cx + kx, y },
        type: 'symmetric',
      },
      {
        x: x + width,
        y: cy,
        cpIn: { x: x + width, y: cy - ky },
        cpOut: { x: x + width, y: cy + ky },
        type: 'symmetric',
      },
      {
        x: cx,
        y: y + height,
        cpIn: { x: cx + kx, y: y + height },
        cpOut: { x: cx - kx, y: y + height },
        type: 'symmetric',
      },
      {
        x,
        y: cy,
        cpIn: { x, y: cy + ky },
        cpOut: { x, y: cy - ky },
        type: 'symmetric',
      },
    ];
  }

  if ((crop.shape === 'polygon' || crop.shape === 'freeform') && crop.points && crop.points.length >= 3) {
    const sourcePts =
      crop.shape === 'freeform' && crop.points.length > 36
        ? simplifyPolygonPoints(crop.points, 1.4)
        : crop.points;
    return sourcePts.map((p) => ({
      x: p.x,
      y: p.y,
      cpIn: null,
      cpOut: null,
      type: 'corner' as EditPointCornerType,
    }));
  }

  // Default: rectangle -> 4 corner anchor vertices
  return [
    { x, y, cpIn: null, cpOut: null, type: 'corner' },
    { x: x + width, y, cpIn: null, cpOut: null, type: 'corner' },
    { x: x + width, y: y + height, cpIn: null, cpOut: null, type: 'corner' },
    { x, y: y + height, cpIn: null, cpOut: null, type: 'corner' },
  ];
}

export function scaleVerticesIntoRect(
  vertices: CropVertex[],
  fromRect: PdfRect,
  toRect: PdfRect
): CropVertex[] {
  const safeFromW = Math.max(fromRect.width, 0.0001);
  const safeFromH = Math.max(fromRect.height, 0.0001);
  const mapPt = (p: PdfPoint): PdfPoint => ({
    x: toRect.x + ((p.x - fromRect.x) / safeFromW) * toRect.width,
    y: toRect.y + ((p.y - fromRect.y) / safeFromH) * toRect.height,
  });

  return vertices.map((v) => {
    const mapped = mapPt(v);
    return {
      x: mapped.x,
      y: mapped.y,
      cpIn: v.cpIn ? mapPt(v.cpIn) : null,
      cpOut: v.cpOut ? mapPt(v.cpOut) : null,
      type: v.type || 'corner',
    };
  });
}

export function isSegmentCurved(v0: CropVertex, v1: CropVertex): boolean {
  return Boolean(v0.cpOut || v1.cpIn);
}

export function getSegmentControlPoints(
  v0: CropVertex,
  v1: CropVertex
): { p0: PdfPoint; c1: PdfPoint; c2: PdfPoint; p1: PdfPoint } {
  return {
    p0: { x: v0.x, y: v0.y },
    c1: v0.cpOut ? { x: v0.cpOut.x, y: v0.cpOut.y } : { x: v0.x, y: v0.y },
    c2: v1.cpIn ? { x: v1.cpIn.x, y: v1.cpIn.y } : { x: v1.x, y: v1.y },
    p1: { x: v1.x, y: v1.y },
  };
}

export function evaluateCubicBezier(
  p0: PdfPoint,
  c1: PdfPoint,
  c2: PdfPoint,
  p1: PdfPoint,
  t: number
): PdfPoint {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  const b0 = u2 * u;
  const b1 = 3 * u2 * t;
  const b2 = 3 * u * t2;
  const b3 = t2 * t;
  return {
    x: b0 * p0.x + b1 * c1.x + b2 * c2.x + b3 * p1.x,
    y: b0 * p0.y + b1 * c1.y + b2 * c2.y + b3 * p1.y,
  };
}

function solveQuadraticExtrema1D(p0: number, c1: number, c2: number, p1: number): number[] {
  const a = 3 * (-p0 + 3 * c1 - 3 * c2 + p1);
  const b = 6 * (p0 - 2 * c1 + c2);
  const c = 3 * (c1 - p0);
  const ts: number[] = [];

  if (Math.abs(a) < 1e-8) {
    if (Math.abs(b) > 1e-8) {
      const t = -c / b;
      if (t > 0 && t < 1) ts.push(t);
    }
    return ts;
  }

  const disc = b * b - 4 * a * c;
  if (disc < 0) return ts;
  const sqrtD = Math.sqrt(disc);
  const t1 = (-b + sqrtD) / (2 * a);
  const t2 = (-b - sqrtD) / (2 * a);
  if (t1 > 0 && t1 < 1) ts.push(t1);
  if (t2 > 0 && t2 < 1 && Math.abs(t2 - t1) > 1e-7) ts.push(t2);
  return ts;
}

/**
 * Computes the exact tight bounding box of a closed cubic Bezier / polygon vertex path.
 */
export function computeVerticesBoundingBox(vertices: CropVertex[]): PdfRect {
  if (vertices.length === 0) return { x: 0, y: 0, width: 0, height: 0 };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const includePt = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  const n = vertices.length;
  for (let i = 0; i < n; i++) {
    const v0 = vertices[i];
    const v1 = vertices[(i + 1) % n];
    includePt(v0.x, v0.y);

    if (isSegmentCurved(v0, v1)) {
      const { p0, c1, c2, p1 } = getSegmentControlPoints(v0, v1);
      const txList = solveQuadraticExtrema1D(p0.x, c1.x, c2.x, p1.x);
      const tyList = solveQuadraticExtrema1D(p0.y, c1.y, c2.y, p1.y);
      for (const t of txList) {
        const pt = evaluateCubicBezier(p0, c1, c2, p1, t);
        includePt(pt.x, pt.y);
      }
      for (const t of tyList) {
        const pt = evaluateCubicBezier(p0, c1, c2, p1, t);
        includePt(pt.x, pt.y);
      }
    }
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

/**
 * Generates an SVG <path d="..."> string from CropVertex[] in projected coordinates.
 */
export function verticesToSvgPath(
  vertices: CropVertex[],
  projectPt: (p: PdfPoint) => PdfPoint = (p) => p
): string {
  if (vertices.length < 2) return '';
  const n = vertices.length;
  const start = projectPt(vertices[0]);
  const parts: string[] = [`M ${start.x.toFixed(2)} ${start.y.toFixed(2)}`];

  for (let i = 0; i < n; i++) {
    const v0 = vertices[i];
    const v1 = vertices[(i + 1) % n];
    const p1 = projectPt(v1);
    if (isSegmentCurved(v0, v1)) {
      const { c1, c2 } = getSegmentControlPoints(v0, v1);
      const sc1 = projectPt(c1);
      const sc2 = projectPt(c2);
      parts.push(
        `C ${sc1.x.toFixed(2)} ${sc1.y.toFixed(2)}, ${sc2.x.toFixed(2)} ${sc2.y.toFixed(
          2
        )}, ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`
      );
    } else {
      parts.push(`L ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`);
    }
  }
  parts.push('Z');
  return parts.join(' ');
}

/**
 * Traces a closed cubic Bezier / polygon path onto an HTML5 Canvas 2D context.
 */
export function traceVerticesOnCanvas(
  ctx: CanvasRenderingContext2D,
  vertices: CropVertex[],
  projectPt: (p: PdfPoint) => PdfPoint
): void {
  if (vertices.length < 3) return;
  const n = vertices.length;
  const start = projectPt(vertices[0]);
  ctx.moveTo(start.x, start.y);

  for (let i = 0; i < n; i++) {
    const v0 = vertices[i];
    const v1 = vertices[(i + 1) % n];
    const p1 = projectPt(v1);
    if (isSegmentCurved(v0, v1)) {
      const { c1, c2 } = getSegmentControlPoints(v0, v1);
      const sc1 = projectPt(c1);
      const sc2 = projectPt(c2);
      ctx.bezierCurveTo(sc1.x, sc1.y, sc2.x, sc2.y, p1.x, p1.y);
    } else {
      ctx.lineTo(p1.x, p1.y);
    }
  }
  ctx.closePath();
}

/**
 * Samples CropVertex[] into flat PdfPoint[] polygon vertices for legacy fallback consumers.
 */
export function flattenVerticesToPoints(
  vertices: CropVertex[],
  stepsPerCurve = 10
): PdfPoint[] {
  const out: PdfPoint[] = [];
  const n = vertices.length;
  for (let i = 0; i < n; i++) {
    const v0 = vertices[i];
    const v1 = vertices[(i + 1) % n];
    out.push({ x: v0.x, y: v0.y });
    if (isSegmentCurved(v0, v1)) {
      const { p0, c1, c2, p1 } = getSegmentControlPoints(v0, v1);
      for (let s = 1; s < stepsPerCurve; s++) {
        out.push(evaluateCubicBezier(p0, c1, c2, p1, s / stepsPerCurve));
      }
    }
  }
  return out;
}

/**
 * Moves an anchor vertex and translates its attached control handles by the same delta.
 */
export function moveVertex(
  vertices: CropVertex[],
  index: number,
  nextPos: PdfPoint,
  pageWidthPt: number,
  pageHeightPt: number
): CropVertex[] {
  if (index < 0 || index >= vertices.length) return vertices;
  const clampedPos = clampPtToBounds(nextPos, pageWidthPt, pageHeightPt);
  const cur = vertices[index];
  const dx = clampedPos.x - cur.x;
  const dy = clampedPos.y - cur.y;

  const next = cloneVertices(vertices);
  next[index] = {
    ...next[index],
    x: clampedPos.x,
    y: clampedPos.y,
    cpIn: cur.cpIn
      ? clampPtToBounds({ x: cur.cpIn.x + dx, y: cur.cpIn.y + dy }, pageWidthPt, pageHeightPt)
      : null,
    cpOut: cur.cpOut
      ? clampPtToBounds({ x: cur.cpOut.x + dx, y: cur.cpOut.y + dy }, pageWidthPt, pageHeightPt)
      : null,
  };
  return next;
}

/**
 * Moves a vertex's incoming or outgoing Bezier control handle while respecting Corner / Smooth / Symmetric rules.
 */
export function moveControlHandle(
  vertices: CropVertex[],
  index: number,
  which: 'cpIn' | 'cpOut',
  nextHandlePos: PdfPoint,
  pageWidthPt: number,
  pageHeightPt: number
): CropVertex[] {
  if (index < 0 || index >= vertices.length) return vertices;
  const next = cloneVertices(vertices);
  const v = next[index];
  const clampedHandle = clampPtToBounds(nextHandlePos, pageWidthPt, pageHeightPt);
  const vx = clampedHandle.x - v.x;
  const vy = clampedHandle.y - v.y;
  const len = Math.hypot(vx, vy);

  if (which === 'cpIn') {
    v.cpIn = clampedHandle;
  } else {
    v.cpOut = clampedHandle;
  }

  const otherKey: 'cpIn' | 'cpOut' = which === 'cpIn' ? 'cpOut' : 'cpIn';
  const cornerType: EditPointCornerType = v.type || 'corner';

  if (cornerType === 'symmetric' && len > 0.001) {
    v[otherKey] = clampPtToBounds(
      { x: v.x - vx, y: v.y - vy },
      pageWidthPt,
      pageHeightPt
    );
  } else if (cornerType === 'smooth' && len > 0.001) {
    const other = v[otherKey];
    if (other) {
      const otherLen = Math.hypot(other.x - v.x, other.y - v.y);
      if (otherLen > 0.001) {
        const ux = vx / len;
        const uy = vy / len;
        v[otherKey] = clampPtToBounds(
          { x: v.x - ux * otherLen, y: v.y - uy * otherLen },
          pageWidthPt,
          pageHeightPt
        );
      }
    }
  }

  return next;
}

/**
 * Changes vertex behavior between Corner, Smooth, and Symmetric (mirroring PowerPoint Edit Points).
 */
export function setVertexType(
  vertices: CropVertex[],
  index: number,
  type: EditPointCornerType,
  pageWidthPt = Infinity,
  pageHeightPt = Infinity
): CropVertex[] {
  if (index < 0 || index >= vertices.length) return vertices;
  const next = cloneVertices(vertices);
  const n = next.length;
  const v = next[index];
  const prev = next[(index - 1 + n) % n];
  const succ = next[(index + 1) % n];
  v.type = type;

  if (type === 'corner') {
    return next;
  }

  const chordX = succ.x - prev.x;
  const chordY = succ.y - prev.y;
  const chordLen = Math.hypot(chordX, chordY) || 1;
  const defaultLen = Math.max(8, Math.min(chordLen * 0.22, 48));

  const inVec = v.cpIn ? { x: v.cpIn.x - v.x, y: v.cpIn.y - v.y } : null;
  const outVec = v.cpOut ? { x: v.cpOut.x - v.x, y: v.cpOut.y - v.y } : null;
  const inLen = inVec ? Math.hypot(inVec.x, inVec.y) : 0;
  const outLen = outVec ? Math.hypot(outVec.x, outVec.y) : 0;

  let dirX = chordX / chordLen;
  let dirY = chordY / chordLen;

  if (inLen > 0.5 && outLen > 0.5) {
    // Average outgoing direction from (out - in)
    const ax = outVec!.x / outLen - inVec!.x / inLen;
    const ay = outVec!.y / outLen - inVec!.y / inLen;
    const aLen = Math.hypot(ax, ay);
    if (aLen > 0.001) {
      dirX = ax / aLen;
      dirY = ay / aLen;
    }
  } else if (outLen > 0.5) {
    dirX = outVec!.x / outLen;
    dirY = outVec!.y / outLen;
  } else if (inLen > 0.5) {
    dirX = -inVec!.x / inLen;
    dirY = -inVec!.y / inLen;
  }

  const targetInLen =
    type === 'symmetric'
      ? inLen > 0.5 && outLen > 0.5
        ? (inLen + outLen) / 2
        : Math.max(inLen, outLen, defaultLen)
      : inLen > 0.5
      ? inLen
      : defaultLen;

  const targetOutLen =
    type === 'symmetric'
      ? targetInLen
      : outLen > 0.5
      ? outLen
      : defaultLen;

  v.cpIn = clampPtToBounds(
    { x: v.x - dirX * targetInLen, y: v.y - dirY * targetInLen },
    pageWidthPt,
    pageHeightPt
  );
  v.cpOut = clampPtToBounds(
    { x: v.x + dirX * targetOutLen, y: v.y + dirY * targetOutLen },
    pageWidthPt,
    pageHeightPt
  );
  return next;
}

/**
 * Converts segment (segmentIndex -> next) between a Straight Segment and a Curved Bezier Segment.
 */
export function setSegmentType(
  vertices: CropVertex[],
  segmentIndex: number,
  curved: boolean,
  pageWidthPt = Infinity,
  pageHeightPt = Infinity
): CropVertex[] {
  const n = vertices.length;
  if (n < 3) return vertices;
  const i = ((segmentIndex % n) + n) % n;
  const j = (i + 1) % n;
  const next = cloneVertices(vertices);

  if (!curved) {
    next[i].cpOut = null;
    next[j].cpIn = null;
    if (next[i].type === 'symmetric') next[i].type = 'corner';
    if (next[j].type === 'symmetric') next[j].type = 'corner';
    return next;
  }

  const v0 = next[i];
  const v1 = next[j];
  const dx = v1.x - v0.x;
  const dy = v1.y - v0.y;
  const segLen = Math.hypot(dx, dy) || 1;
  // Normal bow offset so turning a straight segment curved immediately reveals a gentle sculptable curve
  const nx = -dy / segLen;
  const ny = dx / segLen;
  const bow = Math.min(24, segLen * 0.16);

  if (!v0.cpOut) {
    v0.cpOut = clampPtToBounds(
      { x: v0.x + dx * 0.33 + nx * bow, y: v0.y + dy * 0.33 + ny * bow },
      pageWidthPt,
      pageHeightPt
    );
  }
  if (!v1.cpIn) {
    v1.cpIn = clampPtToBounds(
      { x: v0.x + dx * 0.67 + nx * bow, y: v0.y + dy * 0.67 + ny * bow },
      pageWidthPt,
      pageHeightPt
    );
  }
  return next;
}

/**
 * Inserts a new vertex on segment (segmentIndex -> segmentIndex+1) at parameter t in (0, 1).
 * Uses De Casteljau subdivision when the segment is curved so shape geometry is preserved exactly.
 */
export function insertVertexOnSegment(
  vertices: CropVertex[],
  segmentIndex: number,
  t = 0.5,
  pageWidthPt = Infinity,
  pageHeightPt = Infinity
): { vertices: CropVertex[]; insertedIndex: number } {
  const n = vertices.length;
  if (n < 2) return { vertices, insertedIndex: 0 };
  const i = ((segmentIndex % n) + n) % n;
  const j = (i + 1) % n;
  const safeT = clampVal(t, 0.05, 0.95);
  const next = cloneVertices(vertices);
  const v0 = next[i];
  const v1 = next[j];

  let newVertex: CropVertex;
  if (isSegmentCurved(v0, v1)) {
    const { p0, c1, c2, p1 } = getSegmentControlPoints(v0, v1);
    const lerp = (a: PdfPoint, b: PdfPoint, u: number): PdfPoint => ({
      x: a.x + (b.x - a.x) * u,
      y: a.y + (b.y - a.y) * u,
    });
    const m0 = lerp(p0, c1, safeT);
    const m1 = lerp(c1, c2, safeT);
    const m2 = lerp(c2, p1, safeT);
    const q0 = lerp(m0, m1, safeT);
    const q1 = lerp(m1, m2, safeT);
    const mid = clampPtToBounds(lerp(q0, q1, safeT), pageWidthPt, pageHeightPt);

    v0.cpOut = clampPtToBounds(m0, pageWidthPt, pageHeightPt);
    v1.cpIn = clampPtToBounds(m2, pageWidthPt, pageHeightPt);
    newVertex = {
      x: mid.x,
      y: mid.y,
      cpIn: clampPtToBounds(q0, pageWidthPt, pageHeightPt),
      cpOut: clampPtToBounds(q1, pageWidthPt, pageHeightPt),
      type: 'smooth',
    };
  } else {
    const mid = clampPtToBounds(
      {
        x: v0.x + (v1.x - v0.x) * safeT,
        y: v0.y + (v1.y - v0.y) * safeT,
      },
      pageWidthPt,
      pageHeightPt
    );
    newVertex = {
      x: mid.x,
      y: mid.y,
      cpIn: null,
      cpOut: null,
      type: 'corner',
    };
  }

  const insertedIndex = i + 1;
  next.splice(insertedIndex, 0, newVertex);
  return { vertices: next, insertedIndex };
}

/**
 * Deletes a vertex if more than 3 vertices remain (a closed crop requires >= 3 vertices).
 */
export function deleteVertex(vertices: CropVertex[], index: number): CropVertex[] | null {
  if (vertices.length <= 3 || index < 0 || index >= vertices.length) {
    return null;
  }
  const next = cloneVertices(vertices);
  next.splice(index, 1);
  return next;
}

/**
 * Directly bends a segment when the user drags an edge in Edit Points mode.
 */
export function dragSegmentCurve(
  vertices: CropVertex[],
  segmentIndex: number,
  t: number,
  deltaPt: PdfPoint,
  pageWidthPt: number,
  pageHeightPt: number
): CropVertex[] {
  const n = vertices.length;
  if (n < 3) return vertices;
  const i = ((segmentIndex % n) + n) % n;
  const j = (i + 1) % n;
  const safeT = clampVal(t, 0.15, 0.85);
  const next = cloneVertices(vertices);
  const v0 = next[i];
  const v1 = next[j];

  const baseC1 = v0.cpOut
    ? { x: v0.cpOut.x, y: v0.cpOut.y }
    : { x: v0.x + (v1.x - v0.x) / 3, y: v0.y + (v1.y - v0.y) / 3 };
  const baseC2 = v1.cpIn
    ? { x: v1.cpIn.x, y: v1.cpIn.y }
    : { x: v0.x + ((v1.x - v0.x) * 2) / 3, y: v0.y + ((v1.y - v0.y) * 2) / 3 };

  // Weight shift between C1 and C2 according to t so the curve tracks the pointer cleanly
  const denom = Math.max(0.15, 3 * safeT * (1 - safeT) * (1 - safeT) * (1 - safeT) + 3 * safeT * safeT * (1 - safeT) * safeT);
  const scale = 1 / denom;
  const w1 = (1 - safeT) * scale;
  const w2 = safeT * scale;

  v0.cpOut = clampPtToBounds(
    { x: baseC1.x + deltaPt.x * w1, y: baseC1.y + deltaPt.y * w1 },
    pageWidthPt,
    pageHeightPt
  );
  v1.cpIn = clampPtToBounds(
    { x: baseC2.x + deltaPt.x * w2, y: baseC2.y + deltaPt.y * w2 },
    pageWidthPt,
    pageHeightPt
  );
  if (v0.type === 'symmetric') v0.type = 'corner';
  if (v1.type === 'symmetric') v1.type = 'corner';
  return next;
}

export interface SegmentHitResult {
  segmentIndex: number;
  t: number;
  point: PdfPoint;
  distance: number;
}

/**
 * Finds the closest segment and curve parameter t on the path to a given PDF point.
 */
export function findClosestSegmentHit(
  vertices: CropVertex[],
  pt: PdfPoint,
  stepsPerSegment = 24
): SegmentHitResult | null {
  const n = vertices.length;
  if (n < 2) return null;

  let best: SegmentHitResult | null = null;
  for (let i = 0; i < n; i++) {
    const v0 = vertices[i];
    const v1 = vertices[(i + 1) % n];
    const curved = isSegmentCurved(v0, v1);
    const seg = curved ? getSegmentControlPoints(v0, v1) : null;

    for (let s = 0; s <= stepsPerSegment; s++) {
      const t = s / stepsPerSegment;
      const sample = seg
        ? evaluateCubicBezier(seg.p0, seg.c1, seg.c2, seg.p1, t)
        : { x: v0.x + (v1.x - v0.x) * t, y: v0.y + (v1.y - v0.y) * t };
      const dist = Math.hypot(pt.x - sample.x, pt.y - sample.y);
      if (!best || dist < best.distance) {
        best = {
          segmentIndex: i,
          t,
          point: sample,
          distance: dist,
        };
      }
    }
  }
  return best;
}
