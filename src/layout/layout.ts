/**
 * Positions of classes and notes. Positions are top-left corners in diagram
 * coordinates, stored per class name (and per note id), never in the text.
 *
 * - `computeAutoLayout` arranges everything with dagre (parents above children).
 * - `placeMissing` gives new shapes a free spot near something they connect to,
 *   leaving every existing position untouched.
 */
import dagre from "@dagrejs/dagre";
import type { Diagram, Relation } from "../uml/model";
import { createClassBox, createNoteBox, EDGE_FONT, measureTextWidth, type ShapeBox } from "./metrics";

export interface Point {
  x: number;
  y: number;
}

export type Positions = Record<string, Point>;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const GAP = 48;

/** Box sizes for every class and note in the diagram, keyed by id. */
export function createShapeBoxes(diagram: Diagram): Map<string, ShapeBox> {
  const boxes = new Map<string, ShapeBox>();
  for (const cls of diagram.classes) boxes.set(cls.name, createClassBox(cls));
  for (const note of diagram.notes) boxes.set(note.id, createNoteBox(note));
  return boxes;
}

/**
 * Which end of a relation dagre should rank first. Generalizations and
 * whole-part relations put the decorated end (parent, whole) first; other
 * relations follow the text order.
 */
export function getRankOrder(rel: Relation): [string, string] {
  const checkHierarchical = (end: Relation["fromEnd"]) => end === "triangle" || end === "diamond-filled" || end === "diamond-hollow";
  if (checkHierarchical(rel.toEnd) && !checkHierarchical(rel.fromEnd)) return [rel.to, rel.from];
  return [rel.from, rel.to];
}

/** Arrange all shapes with dagre. */
export function computeAutoLayout(diagram: Diagram, boxes: Map<string, ShapeBox>): Positions {
  const graph = new dagre.graphlib.Graph({ multigraph: true });
  graph.setGraph({ rankdir: diagram.direction, nodesep: 50, ranksep: 70, edgesep: 20, marginx: 40, marginy: 40 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const [id, box] of boxes) graph.setNode(id, { width: box.width, height: box.height });
  diagram.relations.forEach((rel, index) => {
    if (rel.from === rel.to) return;
    const [first, second] = getRankOrder(rel);
    // Labels and multiplicities need room along the line: dagre reserves it for edges with a size.
    const annotated = !!(rel.label || rel.fromCardinality || rel.toCardinality);
    const labelWidth = rel.label ? measureTextWidth(rel.label, EDGE_FONT) + 12 : 24;
    graph.setEdge(first, second, annotated ? { minlen: 1, weight: 1, width: labelWidth, height: 36, labelpos: "c" } : { minlen: 1, weight: 2 }, `r${index}`);
  });
  diagram.notes.forEach((note, index) => {
    if (note.forClass && boxes.has(note.forClass)) graph.setEdge(note.id, note.forClass, { minlen: 1 }, `n${index}`);
  });
  dagre.layout(graph);
  const positions: Positions = {};
  for (const [id, box] of boxes) {
    const node = graph.node(id) as { x: number; y: number } | undefined;
    if (!node) continue;
    positions[id] = { x: Math.round(node.x - box.width / 2), y: Math.round(node.y - box.height / 2) };
  }
  return positions;
}

function checkOverlap(a: Rect, b: Rect, margin: number): boolean {
  return a.x < b.x + b.width + margin && b.x < a.x + a.width + margin && a.y < b.y + b.height + margin && b.y < a.y + a.height + margin;
}

/** Bounding box of placed shapes, or null when nothing is placed. */
export function getBounds(positions: Positions, boxes: Map<string, { width: number; height: number }>): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [id, box] of boxes) {
    const p = positions[id];
    if (!p) continue;
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + box.width);
    maxY = Math.max(maxY, p.y + box.height);
  }
  return minX === Infinity ? null : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Give positions to shapes that have none. Returns the input object when
 * nothing was missing, so callers can skip a state update.
 */
export function placeMissing(diagram: Diagram, boxes: Map<string, ShapeBox>, positions: Positions): Positions {
  const missing = [...boxes.keys()].filter((id) => !positions[id]);
  if (!missing.length) return positions;
  const placedCount = [...boxes.keys()].filter((id) => positions[id]).length;
  if (placedCount === 0) return { ...computeAutoLayout(diagram, boxes) };

  const next: Positions = { ...positions };
  const getTakenRects = (): Rect[] =>
    [...boxes].filter(([id]) => next[id]).map(([id, box]) => ({ ...next[id], width: box.width, height: box.height }));

  for (const id of missing) {
    const box = boxes.get(id)!;
    const neighbors = [
      ...diagram.relations.filter((r) => r.from === id || r.to === id).map((r) => (r.from === id ? r.to : r.from)),
      ...diagram.notes.filter((n) => n.id === id && n.forClass).map((n) => n.forClass!),
      ...diagram.notes.filter((n) => n.forClass === id).map((n) => n.id),
    ].filter((n) => n !== id && next[n]);
    const taken = getTakenRects();
    const candidates: Point[] = [];
    for (const neighbor of neighbors) {
      const p = next[neighbor];
      const nb = boxes.get(neighbor)!;
      const cx = p.x + nb.width / 2 - box.width / 2;
      const cy = p.y + nb.height / 2 - box.height / 2;
      for (let ring = 1; ring <= 4; ring++) {
        candidates.push(
          { x: cx, y: p.y + nb.height + GAP * ring + (ring - 1) * box.height },
          { x: p.x + nb.width + GAP * ring + (ring - 1) * box.width, y: cy },
          { x: p.x - box.width - GAP * ring - (ring - 1) * box.width, y: cy },
          { x: cx, y: p.y - box.height - GAP * ring - (ring - 1) * box.height },
        );
      }
    }
    const bounds = getBounds(next, boxes)!;
    for (let row = 0; row < 20; row++) candidates.push({ x: bounds.x + bounds.width + GAP, y: bounds.y + row * (box.height + GAP / 2) });
    const spot = candidates.find((c) => !taken.some((r) => checkOverlap({ ...c, width: box.width, height: box.height }, r, GAP / 3))) ?? candidates[candidates.length - 1];
    next[id] = { x: Math.round(spot.x), y: Math.round(spot.y) };
  }
  return next;
}

/**
 * Keep a renamed shape where it was: when exactly one class disappeared and
 * exactly one appeared, the new one takes the old one's position.
 */
export function transferRenamedPosition(previousIds: string[], currentIds: string[], positions: Positions): Positions {
  const current = new Set(currentIds);
  const previous = new Set(previousIds);
  const gone = previousIds.filter((id) => !current.has(id) && !id.startsWith("note:"));
  const added = currentIds.filter((id) => !previous.has(id) && !id.startsWith("note:"));
  if (gone.length !== 1 || added.length !== 1 || !positions[gone[0]] || positions[added[0]]) return positions;
  return renamePositionKeys(positions, gone[0], added[0]);
}

/** Move a class's position, and those of its notes, from one name to another. */
export function renamePositionKeys(positions: Positions, oldName: string, newName: string): Positions {
  const next: Positions = {};
  const notePrefix = `note:${oldName}:`;
  for (const [id, p] of Object.entries(positions)) {
    if (id === oldName) next[newName] = p;
    else if (id.startsWith(notePrefix)) next[`note:${newName}:${id.slice(notePrefix.length)}`] = p;
    else if (!(id in next)) next[id] = p;
  }
  return next;
}

/** Drop positions of shapes that no longer exist. */
export function prunePositions(positions: Positions, ids: Iterable<string>): Positions {
  const keep = new Set(ids);
  const stale = Object.keys(positions).filter((id) => !keep.has(id));
  if (!stale.length) return positions;
  const next = { ...positions };
  for (const id of stale) delete next[id];
  return next;
}
