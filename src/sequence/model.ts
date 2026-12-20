/**
 * Model of a Mermaid sequence diagram. As in the class model, everything the
 * canvas can change keeps the source span it came from.
 */
import type { Diagnostic, Span } from "../uml/model";

export type ParticipantKind = "participant" | "actor";

export interface Participant {
  /** The id used in messages. */
  id: string;
  /** Display text from `participant A as Alice`, if any. */
  label: string | null;
  kind: ParticipantKind;
  /** Type from `participant A@{ "type": "database" }`, shown as a stereotype. */
  type: string | null;
  /** Every place the id is written. */
  refs: Span[];
  /** The `participant`/`actor` statement, if declared. */
  declSpan: Span | null;
  /** The `participant` or `actor` keyword of the declaration. */
  keywordSpan: Span | null;
  /** The alias text after `as`. */
  labelSpan: Span | null;
  /** Declared with `create participant` (drawn like any other participant). */
  created: boolean;
}

/** Line style and end of a message arrow. */
export type ArrowHead = "none" | "arrow" | "cross" | "open";

export interface ArrowInfo {
  token: string;
  dashed: boolean;
  head: ArrowHead;
  bidirectional: boolean;
}

/** Every message arrow, longest first so the parser prefers `-->>` over `-->`. */
export const ARROWS: ArrowInfo[] = [
  { token: "<<-->>", dashed: true, head: "arrow", bidirectional: true },
  { token: "<<->>", dashed: false, head: "arrow", bidirectional: true },
  { token: "-->>", dashed: true, head: "arrow", bidirectional: false },
  { token: "->>", dashed: false, head: "arrow", bidirectional: false },
  { token: "-->", dashed: true, head: "none", bidirectional: false },
  { token: "--x", dashed: true, head: "cross", bidirectional: false },
  { token: "--)", dashed: true, head: "open", bidirectional: false },
  { token: "->", dashed: false, head: "none", bidirectional: false },
  { token: "-x", dashed: false, head: "cross", bidirectional: false },
  { token: "-)", dashed: false, head: "open", bidirectional: false },
];

export interface Message {
  /** `m<n>`: the n-th message in the text. */
  id: string;
  from: string;
  to: string;
  fromSpan: Span;
  toSpan: Span;
  arrow: ArrowInfo;
  /** `+` after the arrow: activates the receiver. */
  activate: boolean;
  /** `-` after the arrow: deactivates the sender. */
  deactivate: boolean;
  /** Display text (line breaks decoded). */
  text: string;
  /** The text as written after the colon. */
  textSpan: Span | null;
  span: Span;
  /** Enclosing block id, or null at the top level. */
  parent: string | null;
}

export type NotePlacement = "left of" | "right of" | "over";

export interface SequenceNote {
  /** `n<n>`: the n-th note in the text. */
  id: string;
  placement: NotePlacement;
  /** One participant, or two for `Note over A,B`. */
  targets: string[];
  text: string;
  span: Span;
  parent: string | null;
}

export type BlockKind = "loop" | "alt" | "opt" | "par" | "critical" | "break" | "rect";

/** The keyword that starts another branch of a block kind (`else`, `and`, `option`). */
export const BRANCH_KEYWORDS: Partial<Record<BlockKind, string>> = { alt: "else", par: "and", critical: "option" };

export interface Branch {
  label: string;
  /** The `else …` statement. */
  span: Span;
  labelSpan: Span | null;
}

export interface Block {
  /** `b<n>`: the n-th block in the text. */
  id: string;
  kind: BlockKind;
  /** Condition or description (for `rect`, the color). */
  label: string;
  keywordSpan: Span;
  labelSpan: Span | null;
  /** The opening statement (`loop …`). */
  startSpan: Span;
  /** The closing `end`, or null when it is missing. */
  endSpan: Span | null;
  branches: Branch[];
  parent: string | null;
}

/** What happens, top to bottom; the layout draws one row per event. */
export type SequenceEvent =
  | { type: "message"; id: string }
  | { type: "note"; id: string }
  | { type: "block-start"; id: string }
  | { type: "branch"; id: string; index: number }
  | { type: "block-end"; id: string }
  | { type: "activate" | "deactivate"; participant: string; span: Span; parent: string | null };

export interface SequenceDiagram {
  kind: "sequence";
  /** In drawing order: order of first mention. */
  participants: Participant[];
  messages: Message[];
  notes: SequenceNote[];
  blocks: Block[];
  events: SequenceEvent[];
  /** The `autonumber` statement, if any. */
  autonumber: { span: Span; start: number; step: number } | null;
  title: string | null;
  diagnostics: Diagnostic[];
  /** Offset of the `sequenceDiagram` header line end, or -1 if missing. */
  headerEnd: number;
}

/** Text shown for a participant. */
export function getParticipantTitle(p: Participant): string {
  return p.label ?? p.id;
}

export function findParticipant(diagram: SequenceDiagram, id: string): Participant | undefined {
  return diagram.participants.find((p) => p.id === id);
}

export function findArrow(token: string): ArrowInfo {
  return ARROWS.find((a) => a.token === token) ?? ARROWS[3];
}
