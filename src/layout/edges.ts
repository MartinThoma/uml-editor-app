/**
 * Relation geometry: straight lines between box borders, parallel relations
 * fanned out, self-relations drawn as loops, and UML end decorations.
 */
import type { EndKind, Relation } from "../uml/model";
import type { Point, Rect } from "./layout";
import { EDGE_FONT, measureTextWidth } from "./metrics";

export interface EndShape {
  kind: EndKind;
  /** Polygon points (triangle, diamond), polyline points (arrow) or circle center (lollipop). */
  points: Point[];
  radius?: number;
}

export interface RelationGeometry {
  id: string;
  path: string;
  /** Points along the path used for hit testing and the label position. */
  start: Point;
  end: Point;
  mid: Point;
  fromShape: EndShape | null;
  toShape: EndShape | null;
  fromCardinality: Point | null;
  toCardinality: Point | null;
  label: Point | null;
}

const TRIANGLE_LENGTH = 14;
const TRIANGLE_HALF = 8;
const DIAMOND_LENGTH = 18;
const DIAMOND_HALF = 7;
const ARROW_LENGTH = 11;
const ARROW_HALF = 6;
const LOLLIPOP_RADIUS = 6;
const FAN_STEP = 18;
/** Line height of relation and transition labels (as drawn by the SVG components). */
const LABEL_LINE = 15;
/** Space between a self-loop and its label. */
const LOOP_LABEL_GAP = 3;

function getCenter(r: Rect): Point {
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

/** Where the ray from the rectangle center towards `toward` leaves the rectangle. */
export function clipToRect(rect: Rect, from: Point, toward: Point): Point {
  const dx = toward.x - from.x;
  const dy = toward.y - from.y;
  if (dx === 0 && dy === 0) return from;
  const hw = rect.width / 2;
  const hh = rect.height / 2;
  const cx = rect.x + hw;
  const cy = rect.y + hh;
  // Solve for the first parameter at which the ray from `from` exits the rectangle.
  const ts: number[] = [];
  if (dx !== 0) ts.push(((dx > 0 ? cx + hw : cx - hw) - from.x) / dx);
  if (dy !== 0) ts.push(((dy > 0 ? cy + hh : cy - hh) - from.y) / dy);
  const valid = ts.filter((v) => v >= 0);
  if (!valid.length) return from;
  const t = Math.min(...valid);
  return { x: from.x + dx * t, y: from.y + dy * t };
}

/** The decoration at a line end. `tip` is on the box border, `dir` points from the box out along the line. */
export function createEndShape(kind: EndKind, tip: Point, dir: Point): { shape: EndShape | null; lineEnd: Point } {
  const n = { x: -dir.y, y: dir.x };
  const getOffsetPoint = (along: number, across: number): Point => ({ x: tip.x + dir.x * along + n.x * across, y: tip.y + dir.y * along + n.y * across });
  switch (kind) {
    case "triangle":
      return { shape: { kind, points: [tip, getOffsetPoint(TRIANGLE_LENGTH, TRIANGLE_HALF), getOffsetPoint(TRIANGLE_LENGTH, -TRIANGLE_HALF)] }, lineEnd: getOffsetPoint(TRIANGLE_LENGTH, 0) };
    case "diamond-filled":
    case "diamond-hollow":
      return {
        shape: { kind, points: [tip, getOffsetPoint(DIAMOND_LENGTH / 2, DIAMOND_HALF), getOffsetPoint(DIAMOND_LENGTH, 0), getOffsetPoint(DIAMOND_LENGTH / 2, -DIAMOND_HALF)] },
        lineEnd: getOffsetPoint(DIAMOND_LENGTH, 0),
      };
    case "arrow":
      return { shape: { kind, points: [getOffsetPoint(ARROW_LENGTH, ARROW_HALF), tip, getOffsetPoint(ARROW_LENGTH, -ARROW_HALF)] }, lineEnd: tip };
    case "lollipop":
      return { shape: { kind, points: [getOffsetPoint(LOLLIPOP_RADIUS, 0)], radius: LOLLIPOP_RADIUS }, lineEnd: getOffsetPoint(LOLLIPOP_RADIUS * 2, 0) };
    default:
      return { shape: null, lineEnd: tip };
  }
}

function normalize(v: Point): Point {
  const length = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / length, y: v.y / length };
}

function formatPoint(p: Point): string {
  return `${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}`;
}

/** Offset a cardinality label from the end of a line, to one side of it. */
function placeCardinality(tip: Point, dir: Point): Point {
  const n = { x: -dir.y, y: dir.x };
  // Prefer the side that is up or to the right so labels read naturally.
  const side = n.y < 0 || (n.y === 0 && n.x > 0) ? 1 : -1;
  return { x: tip.x + dir.x * 22 + n.x * 12 * side, y: tip.y + dir.y * 22 + n.y * 12 * side };
}

/** Fan index for each relation among those connecting the same pair of shapes. */
function computeFanOffsets(relations: Relation[]): Map<string, number> {
  const groups = new Map<string, Relation[]>();
  for (const rel of relations) {
    const key = [rel.from, rel.to].sort().join("\u0000");
    groups.set(key, [...(groups.get(key) ?? []), rel]);
  }
  const offsets = new Map<string, number>();
  for (const group of groups.values()) {
    group.forEach((rel, i) => {
      const raw = (i - (group.length - 1) / 2) * FAN_STEP;
      // Keep the offset's sign independent of the relation's direction.
      offsets.set(rel.id, rel.from <= rel.to ? raw : -raw);
    });
  }
  return offsets;
}

/** Corners for the self-loops of one box, in order: top right, bottom right, bottom left, top left. */
const LOOP_CORNERS = [
  { sx: 1, sy: -1 },
  { sx: 1, sy: 1 },
  { sx: -1, sy: 1 },
  { sx: -1, sy: -1 },
] as const;

/**
 * The `index`-th self-loop of a box: from a side to the top or bottom at one
 * corner. Each loop gets its own corner (so labels never sit on another
 * loop); from the fifth on, loops repeat the corners a size larger and
 * the inner loop's label may then touch the outer loop.
 */
function createSelfLoop(rel: Relation, rect: Rect, index: number): RelationGeometry {
  const { sx, sy } = LOOP_CORNERS[index % LOOP_CORNERS.length];
  const size = 26 + Math.floor(index / LOOP_CORNERS.length) * 14;
  const corner = { x: sx > 0 ? rect.x + rect.width : rect.x, y: sy < 0 ? rect.y : rect.y + rect.height };
  const start = { x: corner.x, y: corner.y - sy * Math.min(rect.height / 2, 24) };
  const end = { x: corner.x - sx * Math.min(rect.width / 2, 30), y: corner.y };
  const from = createEndShape(rel.fromEnd, start, { x: sx, y: 0 });
  const to = createEndShape(rel.toEnd, end, { x: 0, y: sy });
  const c1 = { x: start.x + sx * size * 1.6, y: start.y };
  const c2 = { x: end.x, y: end.y + sy * size * 1.6 };
  const path = `M ${formatPoint(from.lineEnd)} C ${formatPoint(c1)} ${formatPoint(c2)} ${formatPoint(to.lineEnd)}`;
  // The outermost point of the loop: the curve at t = 1/2.
  const mid = {
    x: (from.lineEnd.x + 3 * c1.x + 3 * c2.x + to.lineEnd.x) / 8,
    y: (from.lineEnd.y + 3 * c1.y + 3 * c2.y + to.lineEnd.y) / 8,
  };
  return {
    id: rel.id,
    path,
    start,
    end,
    mid,
    fromShape: from.shape,
    toShape: to.shape,
    fromCardinality: rel.fromCardinality ? { x: start.x + sx * 14, y: start.y - sy * 16 } : null,
    toCardinality: rel.toCardinality ? { x: end.x - sx * 16, y: end.y + sy * 10 } : null,
    label: rel.label ? placeLoopLabel(rel.label, mid, sx, sy) : null,
  };
}

/**
 * Center of a self-loop's label: diagonally outward from the loop's outermost
 * point (away from the box corner), with the label's corner next to the loop,
 * so the text touches neither the loop nor the box.
 */
function placeLoopLabel(label: string, apex: Point, sx: number, sy: number): Point {
  const lines = label.split("\n");
  const halfWidth = Math.max(...lines.map((line) => measureTextWidth(line, EDGE_FONT))) / 2;
  const halfHeight = (lines.length * LABEL_LINE) / 2;
  return { x: apex.x + sx * (LOOP_LABEL_GAP + halfWidth), y: apex.y + sy * (LOOP_LABEL_GAP + halfHeight) };
}

/** Where a line leaves a shape; rectangles by default, other modes pass circles and diamonds. */
export type ClipShape = (id: string, rect: Rect, from: Point, toward: Point) => Point;

/** Geometry of every relation whose ends are both placed. */
export function computeRelationGeometry(relations: Relation[], rects: Map<string, Rect>, clip: ClipShape = (_id, rect, from, toward) => clipToRect(rect, from, toward)): RelationGeometry[] {
  const offsets = computeFanOffsets(relations);
  const loops = new Map<string, number>();
  const out: RelationGeometry[] = [];
  for (const rel of relations) {
    const a = rects.get(rel.from);
    const b = rects.get(rel.to);
    if (!a || !b) continue;
    if (rel.from === rel.to) {
      const index = loops.get(rel.from) ?? 0;
      loops.set(rel.from, index + 1);
      out.push(createSelfLoop(rel, a, index));
      continue;
    }
    const ca = getCenter(a);
    const cb = getCenter(b);
    const dir = normalize({ x: cb.x - ca.x, y: cb.y - ca.y });
    const offset = offsets.get(rel.id) ?? 0;
    const n = { x: -dir.y, y: dir.x };
    const sa = { x: ca.x + n.x * offset, y: ca.y + n.y * offset };
    const sb = { x: cb.x + n.x * offset, y: cb.y + n.y * offset };
    const start = clip(rel.from, a, sa, sb);
    const end = clip(rel.to, b, sb, sa);
    const from = createEndShape(rel.fromEnd, start, dir);
    const to = createEndShape(rel.toEnd, end, { x: -dir.x, y: -dir.y });
    const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    out.push({
      id: rel.id,
      path: `M ${formatPoint(from.lineEnd)} L ${formatPoint(to.lineEnd)}`,
      start,
      end,
      mid,
      fromShape: from.shape,
      toShape: to.shape,
      fromCardinality: rel.fromCardinality ? placeCardinality(start, dir) : null,
      toCardinality: rel.toCardinality ? placeCardinality(end, { x: -dir.x, y: -dir.y }) : null,
      label: rel.label ? mid : null,
    });
  }
  return out;
}

/** Dashed connector from a note to the class it annotates. */
export function computeNoteConnector(note: Rect, target: Rect): string | null {
  const cn = getCenter(note);
  const ct = getCenter(target);
  if (checkContains(target, cn) || checkContains(note, ct)) return null;
  const s = clipToRect(note, cn, ct);
  const e = clipToRect(target, ct, cn);
  return `M ${formatPoint(s)} L ${formatPoint(e)}`;
}

function checkContains(r: Rect, p: Point): boolean {
  return p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
}
