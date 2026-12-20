/**
 * Layout of a sequence diagram. Everything follows from the text: participants
 * from left to right in order of first mention, one row per message, note or
 * block line from top to bottom. Nothing is stored.
 */
import { DIAGRAM_FONT_FAMILY, measureTextWidth } from "../layout/metrics";
import type { Point, Rect } from "../layout/layout";
import { getParticipantTitle, type Block, type Message, type SequenceDiagram, type SequenceNote } from "./model";

export const SEQ_TITLE_FONT = `600 14px ${DIAGRAM_FONT_FAMILY}`;
export const SEQ_TEXT_FONT = `400 13px ${DIAGRAM_FONT_FAMILY}`;
export const SEQ_NOTE_FONT = `400 12.5px ${DIAGRAM_FONT_FAMILY}`;
export const SEQ_LABEL_FONT = `600 12px ${DIAGRAM_FONT_FAMILY}`;

const HEAD_PAD_Y = 11;
/** Height of an actor's stick figure above its name. */
export const ACTOR_FIGURE = 40;
export const HEAD_LINE = 18;
const HEAD_PAD_X = 16;
const MIN_HEAD_WIDTH = 96;
const MIN_GAP = 48;
export const SEQ_TEXT_LINE = 17;
export const SEQ_NOTE_LINE = 16;
export const SEQ_NOTE_PAD = 8;
const TEXT_LINE = SEQ_TEXT_LINE;
const NOTE_LINE = SEQ_NOTE_LINE;
const NOTE_PAD = SEQ_NOTE_PAD;
const NOTE_MAX_WIDTH = 220;
const SELF_WIDTH = 34;
export const ACTIVATION_WIDTH = 10;
const FRAME_PAD = 12;

export interface ParticipantLayout {
  id: string;
  /** Selection and position key: `p:<id>`. */
  key: string;
  title: string;
  lines: string[];
  /** Center of the lifeline. */
  x: number;
  /** Head box (top); the same box is repeated at the bottom. */
  head: Rect;
  foot: Rect;
}

export interface MessageLayout {
  message: Message;
  /** Start and end of the arrow line (at the lifelines or activation bars). */
  x1: number;
  x2: number;
  y: number;
  /** Lines of the label, drawn above the arrow. */
  lines: string[];
  /** Rect around the label and line, for selection and in-place editing. */
  rect: Rect;
  self: boolean;
  number: number | null;
}

export interface NoteLayout {
  note: SequenceNote;
  rect: Rect;
  lines: string[];
}

export interface FrameLayout {
  block: Block;
  rect: Rect;
  /** Width of the keyword tab at the top-left. */
  tabWidth: number;
  /** Horizontal dividers for `else`/`and`/`option`, with their labels. */
  dividers: { y: number; label: string }[];
}

export interface ActivationLayout {
  participant: string;
  x: number;
  y1: number;
  y2: number;
}

/** Where a statement sits vertically, so a new message can be inserted where it is dropped. */
export interface RowLayout {
  y: number;
  /** Offset of the start of the statement's line in the text. */
  from: number;
  kind: "message" | "note" | "block-start" | "branch" | "block-end" | "activation";
}

export interface SequenceLayout {
  participants: ParticipantLayout[];
  messages: MessageLayout[];
  notes: NoteLayout[];
  frames: FrameLayout[];
  activations: ActivationLayout[];
  rows: RowLayout[];
  /** Top of the lifelines and bottom of the last row. */
  lifelineTop: number;
  lifelineBottom: number;
  /** Rects of selectable things keyed by selection id (`p:<id>`, `m<n>`, `n<n>`, `b<n>`). */
  rects: Map<string, Rect>;
}

/** Wrap text into lines no wider than `limit`, keeping explicit line breaks. */
export function wrapText(text: string, font: string, limit: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let current = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = current ? `${current} ${word}` : word;
      if (current && measureTextWidth(candidate, font) > limit) {
        lines.push(current);
        current = word;
      } else current = candidate;
    }
    lines.push(current);
  }
  return lines;
}

function getTextWidth(lines: string[], font: string): number {
  return Math.max(0, ...lines.map((l) => measureTextWidth(l, font)));
}

/** Lay out a sequence diagram. `order` overrides the participant order (while dragging). */
export function computeSequenceLayout(diagram: SequenceDiagram, override?: { id: string; x: number } | null): SequenceLayout {
  const messagesById = new Map(diagram.messages.map((m) => [m.id, m]));
  const notesById = new Map(diagram.notes.map((n) => [n.id, n]));
  const blocksById = new Map(diagram.blocks.map((b) => [b.id, b]));

  // Head widths.
  const heads = diagram.participants.map((p) => {
    const title = getParticipantTitle(p);
    const lines = title.split("\n");
    const typeLine = p.type ? `«${p.type}»` : null;
    const width = Math.ceil(Math.max(p.kind === "actor" ? 60 : MIN_HEAD_WIDTH, getTextWidth(typeLine ? [...lines, typeLine] : lines, SEQ_TITLE_FONT) + HEAD_PAD_X * 2));
    return { p, title, lines: typeLine ? [typeLine, ...lines] : lines, width };
  });
  const indexOf = new Map(heads.map((h, i) => [h.p.id, i]));
  // All heads get the height of the tallest, so lifelines start at the same y.
  const headHeight = Math.max(
    HEAD_LINE + HEAD_PAD_Y * 2,
    ...heads.map((h) => h.lines.length * HEAD_LINE + (h.p.kind === "actor" ? ACTOR_FIGURE + 4 : HEAD_PAD_Y * 2)),
  );

  // Minimum distance between neighboring lifelines: room for the heads, then for labels.
  const gaps = heads.slice(1).map((h, i) => (heads[i].width + h.width) / 2 + MIN_GAP);
  const require = (a: number, b: number, distance: number): void => {
    if (a === b || a < 0 || b < 0) return;
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const current = gaps.slice(lo, hi).reduce((s, g) => s + g, 0);
    if (current < distance) gaps[hi - 1] += distance - current;
  };
  const messageLines = new Map<string, string[]>();
  for (const m of diagram.messages) {
    const lines = wrapText(m.text, SEQ_TEXT_FONT, 320);
    messageLines.set(m.id, lines);
    const width = getTextWidth(lines, SEQ_TEXT_FONT) + 36;
    const a = indexOf.get(m.from)!;
    const b = indexOf.get(m.to)!;
    if (a === b) require(a, a + 1 < heads.length ? a + 1 : -1, SELF_WIDTH + width + 20);
    else require(a, b, width);
  }
  const noteLines = new Map<string, string[]>();
  for (const n of diagram.notes) {
    const lines = wrapText(n.text, SEQ_NOTE_FONT, NOTE_MAX_WIDTH - NOTE_PAD * 2);
    noteLines.set(n.id, lines);
    const width = getTextWidth(lines, SEQ_NOTE_FONT) + NOTE_PAD * 2;
    const i = indexOf.get(n.targets[0])!;
    if (n.placement === "right of") require(i, i + 1 < heads.length ? i + 1 : -1, width + 30);
    if (n.placement === "left of") require(i - 1, i, width + 30);
  }

  const centers: number[] = [];
  let x = heads.length ? heads[0].width / 2 : 0;
  heads.forEach((_, i) => {
    if (i > 0) x += gaps[i - 1];
    centers.push(x);
  });

  // While a participant is dragged it follows the pointer; the others keep their places.
  if (override) {
    const i = indexOf.get(override.id);
    if (i !== undefined) centers[i] = override.x;
  }

  const participants: ParticipantLayout[] = heads.map((h, i) => ({
    id: h.p.id,
    key: `p:${h.p.id}`,
    title: h.title,
    lines: h.lines,
    x: centers[i],
    head: { x: centers[i] - h.width / 2, y: 0, width: h.width, height: headHeight },
    foot: { x: centers[i] - h.width / 2, y: 0, width: h.width, height: headHeight },
  }));
  const byId = new Map(participants.map((p) => [p.id, p]));

  // Rows.
  const rows: RowLayout[] = [];
  const messages: MessageLayout[] = [];
  const notes: NoteLayout[] = [];
  const activations: ActivationLayout[] = [];
  const open = new Map<string, number[]>(); // participant → start y of each open activation
  const frameStarts = new Map<string, number>();
  const frameDividers = new Map<string, { y: number; label: string }[]>();
  const frameEnds = new Map<string, number>();
  const lifelineTop = headHeight;
  let y = lifelineTop + 20;
  let number = diagram.autonumber?.start ?? 1;
  const step = diagram.autonumber?.step ?? 1;

  const getDepth = (id: string): number => open.get(id)?.length ?? 0;
  /** x where a line meets a lifeline, at the edge of its activation bars facing `toward`. */
  const getAttachX = (id: string, toward: number): number => {
    const center = byId.get(id)!.x;
    const depth = getDepth(id);
    if (!depth) return center;
    const half = ACTIVATION_WIDTH / 2 + (depth - 1) * (ACTIVATION_WIDTH / 2);
    return toward >= center ? center + half : center - half;
  };
  const activate = (id: string, at: number): void => {
    open.set(id, [...(open.get(id) ?? []), at]);
  };
  const deactivate = (id: string, at: number): void => {
    const stack = open.get(id);
    if (!stack?.length) return;
    const depth = stack.length;
    const start = stack.pop()!;
    activations.push({ participant: id, x: byId.get(id)!.x + (depth - 1) * (ACTIVATION_WIDTH / 2), y1: start, y2: at });
  };

  for (const event of diagram.events) {
    if (event.type === "message") {
      const m = messagesById.get(event.id)!;
      const lines = messageLines.get(m.id)!;
      const textHeight = (m.text ? lines.length : 0) * TEXT_LINE;
      const self = m.from === m.to;
      const from = byId.get(m.from)!;
      const to = byId.get(m.to)!;
      rows.push({ y, from: m.span.from, kind: "message" });
      const lineY = y + textHeight + 10;
      // A `-` return arrow still leaves from the sender's bar; the bar ends at the arrow.
      const x1 = getAttachX(m.from, self ? from.x + 100 : to.x);
      if (m.activate) activate(m.to, lineY);
      const x2 = self ? x1 : getAttachX(m.to, from.x);
      const textWidth = getTextWidth(lines, SEQ_TEXT_FONT);
      const left = self ? x1 : Math.min(x1, x2);
      const width = self ? Math.max(SELF_WIDTH + 12, textWidth + 20) : Math.max(Math.abs(x2 - x1), textWidth + 12);
      const rectX = self ? x1 : (x1 + x2) / 2 - width / 2;
      const height = textHeight + 10 + (self ? 30 : 8);
      messages.push({
        message: m,
        x1,
        x2,
        y: lineY,
        lines: m.text ? lines : [],
        rect: { x: Math.min(rectX, left), y, width, height },
        self,
        number: diagram.autonumber ? Math.round(number * 100) / 100 : null,
      });
      if (diagram.autonumber) number += step;
      if (m.deactivate) deactivate(m.from, lineY);
      y += height + 12;
      continue;
    }
    if (event.type === "note") {
      const n = notesById.get(event.id)!;
      const lines = noteLines.get(n.id)!;
      const width = Math.ceil(Math.max(60, getTextWidth(lines, SEQ_NOTE_FONT) + NOTE_PAD * 2));
      const height = lines.length * NOTE_LINE + NOTE_PAD * 2;
      const first = byId.get(n.targets[0])!;
      const last = byId.get(n.targets[n.targets.length - 1]) ?? first;
      let rect: Rect;
      if (n.placement === "left of") rect = { x: first.x - 12 - width, y, width, height };
      else if (n.placement === "right of") rect = { x: first.x + 12, y, width, height };
      else {
        const lo = Math.min(first.x, last.x);
        const hi = Math.max(first.x, last.x);
        const span = Math.max(width, hi - lo + 40);
        rect = { x: (lo + hi) / 2 - span / 2, y, width: span, height };
      }
      rows.push({ y, from: n.span.from, kind: "note" });
      notes.push({ note: n, rect, lines });
      y += height + 12;
      continue;
    }
    if (event.type === "block-start") {
      const b = blocksById.get(event.id)!;
      rows.push({ y, from: b.startSpan.from, kind: "block-start" });
      frameStarts.set(b.id, y);
      y += b.kind === "rect" ? 12 : 34;
      continue;
    }
    if (event.type === "branch") {
      const b = blocksById.get(event.id)!;
      const branch = b.branches[event.index];
      rows.push({ y, from: branch.span.from, kind: "branch" });
      frameDividers.set(b.id, [...(frameDividers.get(b.id) ?? []), { y: y + 4, label: branch.label }]);
      y += 30;
      continue;
    }
    if (event.type === "block-end") {
      const b = blocksById.get(event.id)!;
      rows.push({ y, from: b.endSpan!.from, kind: "block-end" });
      frameEnds.set(b.id, y + 4);
      y += 16;
      continue;
    }
    rows.push({ y, from: event.span.from, kind: "activation" });
    if (event.type === "activate") activate(event.participant, y);
    else deactivate(event.participant, y);
  }
  const lifelineBottom = y + 10;
  for (const [id, stack] of open) while (stack.length) deactivate(id, lifelineBottom);
  for (const p of participants) p.foot = { ...p.foot, y: lifelineBottom };

  // Frames: span the participants their content touches, enclosing nested frames.
  const frames: FrameLayout[] = [];
  const frameRects = new Map<string, Rect>();
  const getContentRange = (block: Block): [number, number] | null => {
    let lo = Infinity;
    let hi = -Infinity;
    const include = (a: number, b: number): void => {
      lo = Math.min(lo, a);
      hi = Math.max(hi, b);
    };
    for (const m of messages) if (m.message.parent === block.id) {
      // Like Mermaid, a frame spans the boxes of the participants involved, so its tab and labels sit left of the lifeline.
      for (const id of [m.message.from, m.message.to]) {
        const head = byId.get(id)!.head;
        include(head.x + 8, head.x + head.width - 8);
      }
      include(Math.min(m.x1, m.x2), Math.max(m.x1, m.x2) + (m.self ? SELF_WIDTH : 0));
      include(m.rect.x, m.rect.x + m.rect.width);
    }
    for (const n of notes) if (n.note.parent === block.id) include(n.rect.x, n.rect.x + n.rect.width);
    for (const child of diagram.blocks) if (child.parent === block.id) {
      const r = frameRects.get(child.id);
      if (r) include(r.x, r.x + r.width);
    }
    return lo === Infinity ? null : [lo, hi];
  };
  // Children come after their parents in the text: lay out from the innermost.
  for (const block of [...diagram.blocks].reverse()) {
    const top = frameStarts.get(block.id);
    const bottom = frameEnds.get(block.id) ?? lifelineBottom - 4;
    if (top === undefined) continue;
    const range = getContentRange(block) ?? (participants.length ? [participants[0].x, participants[participants.length - 1].x] : [0, 120]);
    const tab = block.kind === "rect" ? 0 : Math.ceil(measureTextWidth(block.kind, SEQ_LABEL_FONT) + 22);
    const labelWidth = block.kind === "rect" || !block.label ? 0 : measureTextWidth(`[${block.label}]`, SEQ_TEXT_FONT) + 16;
    const left = range[0] - FRAME_PAD - 8;
    const width = Math.max(range[1] - range[0] + (FRAME_PAD + 8) * 2, tab + labelWidth + 12);
    const rect = { x: left, y: top, width, height: bottom - top };
    frameRects.set(block.id, rect);
    frames.unshift({ block, rect, tabWidth: tab, dividers: frameDividers.get(block.id) ?? [] });
  }

  const rects = new Map<string, Rect>();
  for (const p of participants) rects.set(p.key, p.head);
  for (const m of messages) rects.set(m.message.id, m.rect);
  for (const n of notes) rects.set(n.note.id, n.rect);
  for (const f of frames) rects.set(f.block.id, { x: f.rect.x, y: f.rect.y, width: Math.max(f.tabWidth, 40), height: 22 });

  return { participants, messages, notes, frames, activations, rows, lifelineTop, lifelineBottom, rects };
}

/** The participant whose column contains `at.x` (head or lifeline), or null. */
export function findParticipantColumn(layout: SequenceLayout, at: Point): string | null {
  if (at.y < 0 || at.y > layout.lifelineBottom + 60) return null;
  let best: { id: string; distance: number } | null = null;
  for (const p of layout.participants) {
    const reach = Math.max(p.head.width / 2, 40);
    const distance = Math.abs(at.x - p.x);
    if (distance <= reach && (!best || distance < best.distance)) best = { id: p.id, distance };
  }
  return best?.id ?? null;
}

/** Index a participant dropped at `x` should get among the others. */
export function getInsertIndex(layout: SequenceLayout, x: number, excluding?: string): number {
  return layout.participants.filter((p) => p.id !== excluding && p.x < x).length;
}

/**
 * Where to insert a statement dropped at `y`: before the first row below it
 * (offset of that line), or null for the end of the diagram.
 */
export function findInsertOffset(layout: SequenceLayout, y: number): number | null {
  const row = layout.rows.find((r) => r.y + 6 > y);
  return row ? row.from : null;
}
