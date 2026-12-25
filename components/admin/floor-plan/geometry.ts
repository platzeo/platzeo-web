import type { FloorPlanElement, Table, FloorPoint } from "@/lib/types";

export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

export function snapValue(value: number, step: number, enabled: boolean): number {
  if (!enabled || step <= 0) return value;
  return Math.round(value / step) * step;
}

export function snapPoint(p: FloorPoint, step: number, enabled: boolean): FloorPoint {
  return { x: snapValue(p.x, step, enabled), y: snapValue(p.y, step, enabled) };
}

export function distance(a: FloorPoint, b: FloorPoint): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/** Closest point on segment AB to point P, plus its t in [0,1] and distance. */
export function projectOnSegment(p: FloorPoint, a: FloorPoint, b: FloorPoint) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return { x: a.x, y: a.y, t: 0, dist: distance(p, a) };
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  const x = a.x + t * dx;
  const y = a.y + t * dy;
  return { x, y, t, dist: Math.hypot(p.x - x, p.y - y) };
}

/** Closest point on a polyline (any of its segments) to P. */
export function projectOnPolyline(p: FloorPoint, points: FloorPoint[]) {
  if (points.length < 2) return null;
  let best: { x: number; y: number; t: number; dist: number; segment: number } | null = null;
  for (let i = 0; i < points.length - 1; i++) {
    const proj = projectOnSegment(p, points[i], points[i + 1]);
    if (!best || proj.dist < best.dist) {
      best = { ...proj, segment: i };
    }
  }
  return best;
}

/**
 * Remove segment `index` from a polyline (segment i is between points[i] and
 * points[i+1]). Returns the new point arrays — usually one (deleting an end
 * segment trims a vertex) or two (deleting a middle segment splits the
 * polyline). Empty array means the polyline is gone (e.g. only one segment
 * left and we removed it).
 */
export function splitPolylineAtSegment(
  points: FloorPoint[],
  index: number,
): FloorPoint[][] {
  if (index < 0 || index >= points.length - 1) return [points];
  const before = points.slice(0, index + 1); // P0..Pi
  const after = points.slice(index + 1);     // P(i+1)..Pn
  const out: FloorPoint[][] = [];
  if (before.length >= 2) out.push(before);
  if (after.length >= 2) out.push(after);
  return out;
}

/** Even-odd point-in-polygon. */
export function pointInPolygon(p: FloorPoint, polygon: FloorPoint[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x, yi = polygon[i].y;
    const xj = polygon[j].x, yj = polygon[j].y;
    const intersect =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Centroid of a polygon (vertex average — fine for label placement). */
export function polygonCentroid(points: FloorPoint[]): FloorPoint {
  if (points.length === 0) return { x: 0, y: 0 };
  let x = 0, y = 0;
  for (const p of points) {
    x += p.x;
    y += p.y;
  }
  return { x: x / points.length, y: y / points.length };
}

/** Bounding box of N points. */
export function pointsBounds(points: FloorPoint[]): Bounds | null {
  if (points.length === 0) return null;
  let minX = points[0].x, minY = points[0].y;
  let maxX = points[0].x, maxY = points[0].y;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

export function unionBounds(a: Bounds | null, b: Bounds | null): Bounds | null {
  if (!a) return b;
  if (!b) return a;
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

/** Compute world-space bounding box of all visible content. */
export function contentBounds(
  tables: Table[],
  elements: FloorPlanElement[],
  tableDims: (t: Table) => { w: number; h: number },
  /** Further rectangles on the plan (placed activities). */
  extra: WorldRect[] = [],
): Bounds | null {
  let bounds: Bounds | null = null;
  for (const r of extra) {
    bounds = unionBounds(bounds, { minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h });
  }
  for (const t of tables) {
    if (t.posX == null || t.posY == null) continue;
    const { w, h } = tableDims(t);
    bounds = unionBounds(bounds, footprintBounds({ x: t.posX, y: t.posY, w, h, rotation: t.rotation }));
  }
  for (const el of elements) {
    if (el.type === "wall" || el.type === "divider" || el.type === "areaShape") {
      bounds = unionBounds(bounds, pointsBounds(el.points));
    } else if (el.type === "door") {
      const r = el.width / 2;
      bounds = unionBounds(bounds, {
        minX: el.x - r,
        minY: el.y - r,
        maxX: el.x + r,
        maxY: el.y + r,
      });
    } else if (el.type === "label") {
      const half = labelHalfSize(el);
      bounds = unionBounds(bounds, {
        minX: el.x - half.w,
        minY: el.y - half.h,
        maxX: el.x + half.w,
        maxY: el.y + half.h,
      });
    }
  }
  return bounds;
}

/** Font size of a label without one of its own (world units). */
export const DEFAULT_LABEL_FONT_SIZE = 2.6;

/**
 * Largest font size a label is drawn with (world units; a table is 7 to 18
 * wide). The API took 4 to 72, which reads like pixels; a stored 12 drew a
 * word across three tables (AOF-07, R1-12). The API now holds a saved value
 * to 1 to 4.5 as well (S3FL-03). The staff app limits it the same.
 */
export const MAX_LABEL_FONT_SIZE = 4.5;
const MIN_LABEL_FONT_SIZE = 1;

/** The font size a label is drawn with: its own, kept inside the plan's range. */
export function labelFontSize(label: { fontSize?: number }): number {
  const fs = label.fontSize;
  if (typeof fs !== "number" || !Number.isFinite(fs)) return DEFAULT_LABEL_FONT_SIZE;
  return Math.min(MAX_LABEL_FONT_SIZE, Math.max(MIN_LABEL_FONT_SIZE, fs));
}

/** Half the drawn width and height of a label, estimated from its text. */
export function labelHalfSize(label: { text: string; fontSize?: number }): { w: number; h: number } {
  const fs = labelFontSize(label);
  return { w: Math.max(fs, label.text.length * fs * 0.3), h: fs * 0.6 };
}

/** Constrain an angle to 0/45/90° increments relative to anchor. */
export function constrainAngle(anchor: FloorPoint, p: FloorPoint): FloorPoint {
  const dx = p.x - anchor.x;
  const dy = p.y - anchor.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return p;
  const angle = Math.atan2(dy, dx);
  const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: anchor.x + Math.cos(snapped) * len,
    y: anchor.y + Math.sin(snapped) * len,
  };
}

/** Hit test an element at world point P. Returns hit kind + element id. */
export function hitTestElement(
  p: FloorPoint,
  elements: FloorPlanElement[],
  tolerance: number,
):
  | { kind: "vertex"; elementId: string; index: number }
  | { kind: "element"; id: string }
  | null {
  // Vertex handles win over edges.
  for (const el of elements) {
    if (el.type === "wall" || el.type === "divider" || el.type === "areaShape") {
      for (let i = 0; i < el.points.length; i++) {
        if (distance(p, el.points[i]) <= tolerance) {
          return { kind: "vertex", elementId: el.id, index: i };
        }
      }
    }
  }
  // Point elements (doors, labels) win over wall/divider/area edges: they're
  // small targets that often sit on top of a wall, so a wall edge passing
  // under them must not shadow the click.
  for (const el of elements) {
    if (el.type === "door") {
      // The door is drawn in a local frame rotated by `angle`: the break-line
      // spans x∈[-w/2, w/2] and the swing arc + panel reach down to y≈w. Test
      // the point inside that whole footprint (un-rotated) so the entire
      // visible door is grabbable — like clicking anywhere on a table's body,
      // not just a tiny circle at the hinge.
      const a = ((el.angle ?? 0) * Math.PI) / 180;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const dx = p.x - el.x;
      const dy = p.y - el.y;
      const lx = dx * cosA + dy * sinA;
      const ly = -dx * sinA + dy * cosA;
      const half = el.width / 2;
      if (
        lx >= -half - tolerance &&
        lx <= half + tolerance &&
        ly >= -tolerance &&
        ly <= el.width + tolerance
      ) {
        return { kind: "element", id: el.id };
      }
    } else if (el.type === "label") {
      // The text itself is the target, however long or large it is.
      const half = labelHalfSize(el);
      if (Math.abs(p.x - el.x) <= half.w + tolerance && Math.abs(p.y - el.y) <= half.h + tolerance) {
        return { kind: "element", id: el.id };
      }
    }
  }
  // Wall / divider / area edges and fills.
  for (const el of elements) {
    if (el.type === "wall" || el.type === "divider") {
      const proj = projectOnPolyline(p, el.points);
      if (proj && proj.dist <= tolerance) return { kind: "element", id: el.id };
    } else if (el.type === "areaShape") {
      // Polygon edges
      const proj = projectOnPolyline(p, [...el.points, el.points[0]]);
      if (proj && proj.dist <= tolerance) return { kind: "element", id: el.id };
      if (pointInPolygon(p, el.points)) return { kind: "element", id: el.id };
    }
  }
  return null;
}

// ── Touch ─────────────────────────────────────────────────────────────

export type WorldRect = { x: number; y: number; w: number; h: number };

/**
 * A table or an activity as it stands on the plan: its box before the turn,
 * and the turn around the centre of that box (degrees, clockwise).
 */
export type Footprint = WorldRect & { rotation?: number | null };

/**
 * How far a point lies outside a footprint, along the footprint's own width
 * and height (0 on an axis where the point is within the box).
 */
export function footprintOffset(p: FloorPoint, r: Footprint): { dx: number; dy: number } {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  let lx = p.x - cx;
  let ly = p.y - cy;
  const turn = (((r.rotation ?? 0) % 360) + 360) % 360;
  if (turn !== 0) {
    // Into the frame of the box: turn the point back.
    const a = (-turn * Math.PI) / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    [lx, ly] = [lx * cos - ly * sin, lx * sin + ly * cos];
  }
  // A quarter turn computed with sines leaves a rounding error at the edge.
  const outside = (v: number) => (v < 1e-9 ? 0 : v);
  return { dx: outside(Math.abs(lx) - r.w / 2), dy: outside(Math.abs(ly) - r.h / 2) };
}

/** True when the point is on the footprint as it is drawn (turned). */
export function insideFootprint(p: FloorPoint, r: Footprint): boolean {
  const { dx, dy } = footprintOffset(p, r);
  return dx === 0 && dy === 0;
}

/** The box around a footprint as it is drawn (turned). */
export function footprintBounds(r: Footprint): Bounds {
  const turn = (((r.rotation ?? 0) % 360) + 360) % 360;
  if (turn === 0) return { minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h };
  const a = (turn * Math.PI) / 180;
  const cos = Math.abs(Math.cos(a));
  const sin = Math.abs(Math.sin(a));
  const halfW = (r.w * cos + r.h * sin) / 2;
  const halfH = (r.w * sin + r.h * cos) / 2;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return { minX: cx - halfW, minY: cy - halfH, maxX: cx + halfW, maxY: cy + halfH };
}

/**
 * The point `distance` below the middle of a footprint's lower side, turned
 * with the footprint: where a line of text under a table has its centre.
 */
export function pointBelow(r: Footprint, distance: number): FloorPoint {
  const a = ((r.rotation ?? 0) * Math.PI) / 180;
  const down = r.h / 2 + distance;
  return { x: r.x + r.w / 2 - Math.sin(a) * down, y: r.y + r.h / 2 + Math.cos(a) * down };
}

/**
 * True when a label of `w` × `h` around `centre`, turned by `rotation`,
 * keeps `margin` away from every footprint (all in world units). Turns are
 * taken to the nearest quarter, which is what the plan offers.
 */
export function labelClearOf(
  centre: FloorPoint,
  w: number,
  h: number,
  rotation: number,
  footprints: Footprint[],
  margin: number,
): boolean {
  return footprints.every((f) => {
    const between = (((rotation - (f.rotation ?? 0)) % 180) + 180) % 180;
    const crosswise = between >= 45 && between < 135;
    const { dx, dy } = footprintOffset(centre, f);
    return dx >= (crosswise ? h : w) / 2 + margin || dy >= (crosswise ? w : h) / 2 + margin;
  });
}

/**
 * The table a finger was aimed at. Tables can be 17 px small at fit zoom, so
 * a tap next to one still counts: a finger reaches `reach` beyond every
 * footprint, and further where the footprint is smaller than `minSize`, so
 * that each one is a target of at least `minSize` across (all in world
 * units, measured along the footprint's own sides). Of the footprints the
 * point is within reach of, the one whose edge is nearest wins, so two small
 * neighbours share the room between them and neither has a dead strip. A
 * point on a footprint has distance 0; of several of those the last in the
 * list wins, which is the one drawn on top.
 */
export function touchTarget<T extends Footprint>(
  p: FloorPoint,
  footprints: T[],
  minSize: number,
  reach: number,
): { target: T; distance: number } | null {
  let best: T | null = null;
  let bestDist = Infinity;
  for (const r of footprints) {
    const { dx, dy } = footprintOffset(p, r);
    if (dx > Math.max(reach, (minSize - r.w) / 2) || dy > Math.max(reach, (minSize - r.h) / 2)) continue;
    const dist = Math.hypot(dx, dy);
    if (dist < bestDist || (dist === 0 && bestDist === 0)) {
      best = r;
      bestDist = dist;
    }
  }
  return best ? { target: best, distance: bestDist } : null;
}

export type View = { zoom: number; panX: number; panY: number };

/**
 * Viewport during a two-finger pinch. `base` is the viewport when the second
 * finger came down, `startMid` / `startDist` the midpoint (in canvas pixels)
 * and distance of the fingers at that moment. The world point that was under
 * the midpoint stays under it while the fingers move, so the plan zooms
 * around the fingers and follows them when both move the same way.
 */
export function pinchViewport(
  base: View,
  startMid: FloorPoint,
  startDist: number,
  mid: FloorPoint,
  dist: number,
  minZoom: number,
  maxZoom: number,
): View {
  const ratio = startDist > 0 ? dist / startDist : 1;
  const zoom = Math.min(maxZoom, Math.max(minZoom, base.zoom * ratio));
  const worldX = (startMid.x - base.panX) / base.zoom;
  const worldY = (startMid.y - base.panY) / base.zoom;
  return { zoom, panX: mid.x - worldX * zoom, panY: mid.y - worldY * zoom };
}

/**
 * Viewport that shows `bounds` as large as the canvas allows, centred, with
 * `margin` pixels free on every side (room for the chairs around a table).
 */
export function fitViewport(
  bounds: Bounds,
  viewportW: number,
  viewportH: number,
  margin: number,
  minZoom: number,
  maxZoom: number,
): View {
  const w = Math.max(1, bounds.maxX - bounds.minX);
  const h = Math.max(1, bounds.maxY - bounds.minY);
  const availW = Math.max(1, viewportW - 2 * margin);
  const availH = Math.max(1, viewportH - 2 * margin);
  const zoom = Math.min(maxZoom, Math.max(minZoom, Math.min(availW / w, availH / h)));
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  return { zoom, panX: viewportW / 2 - cx * zoom, panY: viewportH / 2 - cy * zoom };
}

/** A table as large as a thumb, in pixels. */
export const THUMB_PX = 44;
/** A plan with one tiny table is not blown up without end for it. */
const MOST_ENLARGED = 3;

/**
 * How a plan opens on a phone: so large that its smallest table can be hit
 * with a thumb, also when the plan is then wider than the screen. What does
 * not fit begins at its upper left corner and is moved with a finger.
 */
export function thumbViewport(
  bounds: Bounds,
  /** The shorter side of the smallest table, in world units. */
  smallest: number,
  viewportW: number,
  viewportH: number,
  margin: number,
  minZoom: number,
  maxZoom: number,
): View {
  const whole = fitViewport(bounds, viewportW, viewportH, margin, minZoom, maxZoom);
  const zoom = Math.min(maxZoom, whole.zoom * MOST_ENLARGED, Math.max(whole.zoom, THUMB_PX / Math.max(0.1, smallest)));
  const place = (from: number, to: number, room: number) =>
    (to - from) * zoom + 2 * margin > room ? margin - from * zoom : room / 2 - ((from + to) / 2) * zoom;
  return {
    zoom,
    panX: place(bounds.minX, bounds.maxX, viewportW),
    panY: place(bounds.minY, bounds.maxY, viewportH),
  };
}
