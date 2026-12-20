/**
 * Layout of a state diagram. Simple states, start/end points, pseudo-states,
 * empty composites and notes have stored positions (like classes); a
 * composite with children is a frame around them, so it has no position of
 * its own and moving it moves its children.
 */
import dagre from "@dagrejs/dagre";
import { clipToRect } from "../layout/edges";
import { getBounds, type Point, type Positions, type Rect } from "../layout/layout";
import { createNoteBox, DIAGRAM_FONT_FAMILY, measureTextWidth, type NoteBox } from "../layout/metrics";
import type { Note } from "../uml/model";
import { getCompositeTitle, getStateBodyLines, getStateTitle, type StateDiagram, type StateNode } from "./model";

export const STATE_TITLE_FONT = `600 14px ${DIAGRAM_FONT_FAMILY}`;
export const STATE_TEXT_FONT = `400 13px ${DIAGRAM_FONT_FAMILY}`;
export const FRAME_PAD = 16;
export const FRAME_HEADER = 32;
const MIN_STATE_WIDTH = 96;
const STATE_HEADER = 38;
const STATE_LINE = 18;
const GAP = 48;

export interface StateBox {
  kind: "state" | "start" | "end" | "choice" | "fork" | "join" | "composite";
  id: string;
  width: number;
  height: number;
  title: string;
  lines: string[];
}

export type StateShapeBox = StateBox | NoteBox;

/** Whether a state is drawn as a frame around its children (instead of a box with a position). */
export function checkHasChildren(diagram: StateDiagram, key: string): boolean {
  return diagram.states.some((s) => s.parent === key);
}

function createStateBox(node: StateNode, diagram: StateDiagram): StateBox {
  const horizontal = diagram.direction === "TB" || diagram.direction === "BT";
  switch (node.kind) {
    case "start":
      return { kind: "start", id: node.key, width: 20, height: 20, title: "", lines: [] };
    case "end":
      return { kind: "end", id: node.key, width: 24, height: 24, title: "", lines: [] };
    case "choice":
      return { kind: "choice", id: node.key, width: 32, height: 32, title: "", lines: [] };
    case "fork":
    case "join":
      return { kind: node.kind, id: node.key, width: horizontal ? 90 : 9, height: horizontal ? 9 : 90, title: "", lines: [] };
    default: {
      if (node.composite) {
        const title = getCompositeTitle(node);
        return { kind: "composite", id: node.key, width: Math.ceil(Math.max(160, measureTextWidth(title, STATE_TITLE_FONT) + 32)), height: 80, title, lines: [] };
      }
      const title = getStateTitle(node);
      const lines = getStateBodyLines(node);
      const width = Math.ceil(Math.max(MIN_STATE_WIDTH, measureTextWidth(title, STATE_TITLE_FONT) + 32, ...lines.map((l) => measureTextWidth(l, STATE_TEXT_FONT) + 28)));
      const height = STATE_HEADER + (lines.length ? lines.length * STATE_LINE + 12 : 0);
      return { kind: "state", id: node.key, width, height, title, lines };
    }
  }
}

/** Boxes for everything that has a position: leaf states, empty composites and notes. */
export function createStateBoxes(diagram: StateDiagram): Map<string, StateShapeBox> {
  const boxes = new Map<string, StateShapeBox>();
  for (const node of diagram.states) {
    if (node.composite && checkHasChildren(diagram, node.key)) continue;
    boxes.set(node.key, createStateBox(node, diagram));
  }
  for (const note of diagram.notes) boxes.set(note.id, createNoteBox({ id: note.id, text: note.text, forClass: null, span: note.span } satisfies Note));
  return boxes;
}

/** Composites with children, innermost first. */
function listFrames(diagram: StateDiagram): StateNode[] {
  const byKey = new Map(diagram.states.map((s) => [s.key, s]));
  const getDepth = (node: StateNode): number => {
    let depth = 0;
    let parent = node.parent;
    while (parent) {
      depth++;
      parent = byKey.get(parent)?.parent ?? null;
    }
    return depth;
  };
  return diagram.states.filter((s) => s.composite && checkHasChildren(diagram, s.key)).sort((a, b) => getDepth(b) - getDepth(a));
}

/** Keys of everything inside a composite (states at any depth and their notes). */
export function listDescendants(diagram: StateDiagram, key: string): string[] {
  const out: string[] = [];
  const visit = (parent: string): void => {
    for (const s of diagram.states) {
      if (s.parent !== parent) continue;
      out.push(s.key);
      for (const n of diagram.notes) if (n.target === s.key) out.push(n.id);
      visit(s.key);
    }
  };
  visit(key);
  return out;
}

/**
 * Rectangles of every shape: positioned boxes, then frames around children
 * (innermost first). `override` moves one shape while it is dragged; moving a
 * frame moves everything inside it.
 */
export function computeStateRects(
  diagram: StateDiagram,
  boxes: Map<string, StateShapeBox>,
  positions: Positions,
  override?: { id: string; pos: Point } | null,
): Map<string, Rect> {
  const rects = new Map<string, Rect>();
  let effective = positions;
  if (override && !boxes.has(override.id)) {
    // A frame is dragged: shift its contents by the frame's displacement.
    const current = computeStateRects(diagram, boxes, positions, null).get(override.id);
    if (current) {
      const dx = override.pos.x - current.x;
      const dy = override.pos.y - current.y;
      effective = { ...positions };
      for (const key of listDescendants(diagram, override.id)) {
        const p = positions[key];
        if (p) effective[key] = { x: p.x + dx, y: p.y + dy };
      }
    }
  } else if (override) effective = { ...positions, [override.id]: override.pos };
  for (const [id, box] of boxes) {
    const p = effective[id];
    if (p) rects.set(id, { x: p.x, y: p.y, width: box.width, height: box.height });
  }
  for (const frame of listFrames(diagram)) {
    const children = diagram.states.filter((s) => s.parent === frame.key).map((s) => rects.get(s.key)).filter((r): r is Rect => !!r);
    if (!children.length) continue;
    const minX = Math.min(...children.map((r) => r.x));
    const minY = Math.min(...children.map((r) => r.y));
    const maxX = Math.max(...children.map((r) => r.x + r.width));
    const maxY = Math.max(...children.map((r) => r.y + r.height));
    const title = getCompositeTitle(frame);
    const width = Math.max(maxX - minX + FRAME_PAD * 2, measureTextWidth(title, STATE_TITLE_FONT) + 32);
    rects.set(frame.key, { x: minX - FRAME_PAD, y: minY - FRAME_HEADER - 6, width, height: maxY - minY + FRAME_HEADER + 6 + FRAME_PAD });
  }
  return rects;
}

/** Where a line toward `toward` leaves a shape: circles and diamonds are clipped to their outline. */
export function clipToShape(box: StateShapeBox | undefined, rect: Rect, from: Point, toward: Point): Point {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const dx = toward.x - from.x;
  const dy = toward.y - from.y;
  const length = Math.hypot(dx, dy);
  if (box && box.kind !== "note" && length > 0 && (box.kind === "start" || box.kind === "end" || box.kind === "choice")) {
    const ux = dx / length;
    const uy = dy / length;
    if (box.kind === "choice") {
      const t = 1 / (Math.abs(ux) / (rect.width / 2) + Math.abs(uy) / (rect.height / 2));
      return { x: cx + ux * t, y: cy + uy * t };
    }
    const r = rect.width / 2;
    return { x: cx + ux * r, y: cy + uy * r };
  }
  return clipToRect(rect, from, toward);
}

/** The shape a transition attaches to for layout: a frame is represented by its start point or first child. */
function getLayoutEndpoint(diagram: StateDiagram, key: string, boxes: Map<string, StateShapeBox>): string | null {
  if (boxes.has(key)) return key;
  const start = diagram.states.find((s) => s.parent === key && s.kind === "start");
  if (start && boxes.has(start.key)) return start.key;
  const child = diagram.states.find((s) => s.parent === key);
  return child ? getLayoutEndpoint(diagram, child.key, boxes) : null;
}

/** Arrange everything with dagre, composites as clusters. */
export function computeStateAutoLayout(diagram: StateDiagram, boxes: Map<string, StateShapeBox>): Positions {
  const graph = new dagre.graphlib.Graph({ multigraph: true, compound: true });
  graph.setGraph({ rankdir: diagram.direction, nodesep: 48, ranksep: 60, edgesep: 20, marginx: 40, marginy: 40 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const [id, box] of boxes) graph.setNode(id, { width: box.width, height: box.height });
  for (const frame of listFrames(diagram)) graph.setNode(frame.key, { paddingTop: FRAME_HEADER });
  for (const node of diagram.states) if (node.parent && graph.hasNode(node.parent) && graph.hasNode(node.key)) graph.setParent(node.key, node.parent);
  diagram.transitions.forEach((t, index) => {
    const from = getLayoutEndpoint(diagram, t.from, boxes);
    const to = getLayoutEndpoint(diagram, t.to, boxes);
    if (!from || !to || from === to) return;
    graph.setEdge(from, to, t.label ? { minlen: 1, width: measureTextWidth(t.label, STATE_TEXT_FONT) + 12, height: 24, labelpos: "c" } : { minlen: 1 }, `t${index}`);
  });
  diagram.notes.forEach((note, index) => {
    const target = getLayoutEndpoint(diagram, note.target, boxes);
    if (!target) return;
    const parent = diagram.states.find((s) => s.key === note.target)?.parent;
    if (parent && graph.hasNode(parent)) graph.setParent(note.id, parent);
    graph.setEdge(note.id, target, { minlen: 1 }, `n${index}`);
  });
  dagre.layout(graph);
  const positions: Positions = {};
  for (const [id, box] of boxes) {
    const node = graph.node(id) as { x: number; y: number } | undefined;
    if (node) positions[id] = { x: Math.round(node.x - box.width / 2), y: Math.round(node.y - box.height / 2) };
  }
  return positions;
}

function checkOverlap(a: Rect, b: Rect, margin: number): boolean {
  return a.x < b.x + b.width + margin && b.x < a.x + a.width + margin && a.y < b.y + b.height + margin && b.y < a.y + a.height + margin;
}

/**
 * Give positions to shapes that have none, keeping every existing position.
 * New shapes go next to something they connect to, inside their composite,
 * or to the right of everything.
 */
export function placeMissingStates(diagram: StateDiagram, boxes: Map<string, StateShapeBox>, positions: Positions): Positions {
  const missing = [...boxes.keys()].filter((id) => !positions[id]);
  if (!missing.length) return positions;
  if (![...boxes.keys()].some((id) => positions[id])) return computeStateAutoLayout(diagram, boxes);
  const byKey = new Map(diagram.states.map((s) => [s.key, s]));
  const next: Positions = { ...positions };
  for (const id of missing) {
    const box = boxes.get(id)!;
    const rects = computeStateRects(diagram, boxes, next);
    const note = diagram.notes.find((n) => n.id === id);
    const node = byKey.get(id);
    const parent = note ? (byKey.get(note.target)?.parent ?? null) : (node?.parent ?? null);
    // Obstacles: every shape, and frames this shape is not inside.
    const obstacles = [...rects].filter(([key]) => key !== id && !(parent && (key === parent || listDescendants(diagram, key).includes(parent)))).map(([, r]) => r);
    const candidates: Point[] = [];
    const neighbors = note
      ? [note.target]
      : [...diagram.transitions.filter((t) => t.from === id || t.to === id).map((t) => (t.from === id ? t.to : t.from)), ...diagram.notes.filter((n) => n.target === id).map((n) => n.id)];
    for (const neighbor of neighbors) {
      const r = rects.get(neighbor);
      if (!r || neighbor === id) continue;
      const cx = r.x + r.width / 2 - box.width / 2;
      const cy = r.y + r.height / 2 - box.height / 2;
      if (note) candidates.push(note.side === "left" ? { x: r.x - box.width - 28, y: cy } : { x: r.x + r.width + 28, y: cy });
      for (let ring = 1; ring <= 4; ring++) {
        candidates.push(
          { x: cx, y: r.y + r.height + GAP * ring + (ring - 1) * box.height },
          { x: r.x + r.width + GAP * ring + (ring - 1) * box.width, y: cy },
          { x: r.x - box.width - GAP * ring - (ring - 1) * box.width, y: cy },
          { x: cx, y: r.y - box.height - GAP * ring - (ring - 1) * box.height },
        );
      }
    }
    if (parent) {
      const frame = rects.get(parent);
      if (frame && !boxes.has(parent)) {
        for (let row = 0; row < 6; row++) candidates.push({ x: frame.x + frame.width - FRAME_PAD + GAP / 2, y: frame.y + FRAME_HEADER + 6 + row * (box.height + GAP / 2) });
      } else if (positions[parent]) candidates.push({ x: positions[parent].x + FRAME_PAD, y: positions[parent].y + FRAME_HEADER + 6 });
    }
    const bounds = getBounds(next, boxes) ?? { x: 40, y: 40, width: 0, height: 0 };
    for (let row = 0; row < 20; row++) candidates.push({ x: bounds.x + bounds.width + GAP, y: bounds.y + row * (box.height + GAP / 2) });
    const spot = candidates.find((c) => !obstacles.some((r) => checkOverlap({ ...c, width: box.width, height: box.height }, r, GAP / 3))) ?? candidates[candidates.length - 1];
    next[id] = { x: Math.round(spot.x), y: Math.round(spot.y) };
  }
  return next;
}

/** Positions after a shape is moved to `pos`: a frame moves everything inside it. */
export function moveStateShape(diagram: StateDiagram, boxes: Map<string, StateShapeBox>, positions: Positions, id: string, pos: Point): Positions {
  if (boxes.has(id)) return { ...positions, [id]: pos };
  const current = computeStateRects(diagram, boxes, positions).get(id);
  if (!current) return positions;
  const dx = pos.x - current.x;
  const dy = pos.y - current.y;
  const next = { ...positions };
  for (const key of listDescendants(diagram, id)) if (next[key]) next[key] = { x: next[key].x + dx, y: next[key].y + dy };
  return next;
}

/** Keep a renamed state's position (and its notes') under the new name. */
export function renameStatePositionKeys(positions: Positions, oldKey: string, newKey: string): Positions {
  const next: Positions = {};
  const notePrefix = `note:${oldKey}:`;
  for (const [id, p] of Object.entries(positions)) {
    if (id === oldKey) next[newKey] = p;
    else if (id.startsWith(notePrefix)) next[`note:${newKey}:${id.slice(notePrefix.length)}`] = p;
    else if (id.startsWith(`${oldKey}/`)) next[`${newKey}/${id.slice(oldKey.length + 1)}`] = p;
    else if (!(id in next)) next[id] = p;
  }
  return next;
}
