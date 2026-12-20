/**
 * Canvas edits of a sequence diagram, written back into the Mermaid text.
 * Each function takes the text and its parse and returns new text; only the
 * statements involved change.
 */
import { encodeMermaidText } from "../common/source";
import { appendStatements, applyReplacements, getLineIndent, getLineStart, getLineStatementSpan, removeStatements } from "../uml/edits";
import type { Span } from "../uml/model";
import {
  BRANCH_KEYWORDS,
  type Block,
  type BlockKind,
  type Message,
  type NotePlacement,
  type Participant,
  type ParticipantKind,
  type SequenceDiagram,
  type SequenceNote,
} from "./model";

const HEADER = "sequenceDiagram";
const RESERVED = new Set(["end", "participant", "actor", "as", "loop", "alt", "else", "opt", "par", "and", "critical", "option", "break", "rect", "note", "activate", "deactivate", "autonumber", "box", "title", "create", "destroy"]);

/** Whether `id` can be written as a participant id that reads back the same. */
export function checkValidParticipantId(id: string): boolean {
  const trimmed = id.trim();
  return /^[\p{L}\p{N}_][\p{L}\p{N}_.]*$/u.test(trimmed) && !RESERVED.has(trimmed.toLowerCase());
}

/** A fresh id: `Participant`, `Participant2`, ... */
export function createUniqueParticipantId(diagram: SequenceDiagram, base = "Participant"): string {
  const taken = new Set(diagram.participants.map((p) => p.id));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

/** Indentation of the first statement after the header, or two spaces. */
function detectBodyIndent(text: string, diagram: SequenceDiagram): string {
  const after = diagram.headerEnd >= 0 ? text.slice(diagram.headerEnd) : text;
  const line = after.split("\n").find((l, i) => (diagram.headerEnd >= 0 ? i > 0 : true) && l.trim() && !l.trim().startsWith("```"));
  if (line) return /^[ \t]*/.exec(line)![0];
  const headerIndent = diagram.headerEnd >= 0 ? getLineIndent(text, diagram.headerEnd) : "";
  return headerIndent + "  ";
}

/** Insert lines right after the header line (or at the start), with the body indentation. */
function insertAfterHeader(text: string, diagram: SequenceDiagram, lines: string[]): string {
  const indent = detectBodyIndent(text, diagram);
  if (diagram.headerEnd < 0) {
    if (!text.trim()) return `${HEADER}\n${lines.map((l) => indent + l).join("\n")}\n`;
    return lines.map((l) => indent + l).join("\n") + "\n" + text;
  }
  return applyReplacements(text, [{ from: diagram.headerEnd, to: diagram.headerEnd, insert: lines.map((l) => `\n${indent}${l}`).join("") }]);
}

/**
 * Put participants in `order` by writing one declaration per participant in a
 * block, where the first declaration was (or after the header). Existing
 * declarations keep their text; `overrides` replaces a declaration or adds
 * one for a new participant.
 */
export function setParticipantOrder(text: string, diagram: SequenceDiagram, order: string[], overrides = new Map<string, string>()): string {
  const byId = new Map(diagram.participants.map((p) => [p.id, p]));
  const statements = order.map((id) => {
    const override = overrides.get(id);
    if (override) return override;
    const p = byId.get(id);
    if (p?.declSpan) return text.slice(p.declSpan.from, p.declSpan.to);
    return `${p?.kind ?? "participant"} ${id}`;
  });
  const declared = diagram.participants.filter((p) => p.declSpan).sort((a, b) => a.declSpan!.from - b.declSpan!.from);
  if (!declared.length) return insertAfterHeader(text, diagram, statements);
  // Replace the first declaration with the whole block, then remove the others.
  const first = declared[0].declSpan!;
  const block = statements.join(`\n${getLineIndent(text, first.from)}`);
  const replaced = applyReplacements(text, [{ ...first, insert: block }]);
  const shift = block.length - (first.to - first.from);
  return removeStatements(replaced, declared.slice(1).map((p) => ({ from: p.declSpan!.from + shift, to: p.declSpan!.to + shift })));
}

/** Add a participant (or actor) at position `index` among the others. */
export function addParticipant(text: string, diagram: SequenceDiagram, id: string, kind: ParticipantKind, index: number): string {
  const statement = `${kind} ${id}`;
  const ids = diagram.participants.map((p) => p.id);
  if (index >= ids.length) {
    // Last: a declaration after everything else keeps the order without touching other lines.
    const declared = diagram.participants.filter((p) => p.declSpan);
    if (declared.length === ids.length && declared.length) {
      const last = declared.reduce((a, b) => (a.declSpan!.from > b.declSpan!.from ? a : b)).declSpan!;
      return applyReplacements(text, [{ from: last.to, to: last.to, insert: `\n${getLineIndent(text, last.from)}${statement}` }]);
    }
    if (!ids.length) return insertAfterHeader(text, diagram, [statement]);
    return appendStatements(text, diagram.headerEnd, [statement], HEADER);
  }
  const order = [...ids.slice(0, index), id, ...ids.slice(index)];
  return setParticipantOrder(text, diagram, order, new Map([[id, statement]]));
}

/** Move a participant to `index` (counted among the other participants). */
export function moveParticipant(text: string, diagram: SequenceDiagram, id: string, index: number): string {
  const others = diagram.participants.map((p) => p.id).filter((p) => p !== id);
  const order = [...others.slice(0, index), id, ...others.slice(index)];
  if (order.every((p, i) => diagram.participants[i].id === p)) return text;
  return setParticipantOrder(text, diagram, order);
}

export function renameParticipant(text: string, p: Participant, newId: string): string {
  return applyReplacements(text, p.refs.map((span) => ({ ...span, insert: newId.trim() })));
}

/** Set or clear the alias (`participant A as Alice`). */
export function setParticipantLabel(text: string, diagram: SequenceDiagram, p: Participant, label: string): string {
  const value = encodeMermaidText(label);
  if (p.labelSpan) {
    if (!value) {
      const decl = text.slice(p.declSpan!.from, p.labelSpan.from);
      const as = /\s+as\s+$/.exec(decl);
      return applyReplacements(text, [{ from: as ? p.declSpan!.from + as.index : p.labelSpan.from, to: p.labelSpan.to, insert: "" }]);
    }
    return applyReplacements(text, [{ ...p.labelSpan, insert: value }]);
  }
  if (!value) return text;
  if (p.declSpan) return applyReplacements(text, [{ from: p.declSpan.to, to: p.declSpan.to, insert: ` as ${value}` }]);
  return setParticipantOrder(text, diagram, diagram.participants.map((q) => q.id), new Map([[p.id, `${p.kind} ${p.id} as ${value}`]]));
}

export function setParticipantKind(text: string, diagram: SequenceDiagram, p: Participant, kind: ParticipantKind): string {
  if (p.kind === kind) return text;
  if (p.keywordSpan) return applyReplacements(text, [{ ...p.keywordSpan, insert: kind }]);
  return setParticipantOrder(text, diagram, diagram.participants.map((q) => q.id), new Map([[p.id, `${kind} ${p.id}`]]));
}

/** Delete a participant and every statement that mentions it. */
export function deleteParticipant(text: string, p: Participant): string {
  return removeStatements(text, p.refs.map((ref) => getLineStatementSpan(text, ref.from)));
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

export interface ArrowChoice {
  token: string;
  label: string;
}

/** Arrow types offered in the UI, with what they usually mean. */
export const ARROW_CHOICES: ArrowChoice[] = [
  { token: "->>", label: "Synchronous call (solid, arrowhead)" },
  { token: "-->>", label: "Reply (dotted, arrowhead)" },
  { token: "-)", label: "Asynchronous (solid, open arrow)" },
  { token: "--)", label: "Asynchronous reply (dotted, open arrow)" },
  { token: "->", label: "Solid line without arrowhead" },
  { token: "-->", label: "Dotted line without arrowhead" },
  { token: "-x", label: "Lost / cancel (solid, cross)" },
  { token: "--x", label: "Lost / cancel (dotted, cross)" },
  { token: "<<->>", label: "Both directions (solid)" },
  { token: "<<-->>", label: "Both directions (dotted)" },
];

/** Insert a statement before the line at `at` (a statement offset), or append it at the end. */
function insertStatement(text: string, diagram: SequenceDiagram, statement: string, at: number | null): string {
  if (at === null) return appendStatements(text, diagram.headerEnd, [statement], HEADER);
  const lineStart = getLineStart(text, at);
  const indent = getLineIndent(text, at);
  const lineEnd = text.indexOf("\n", at);
  const current = text.slice(at, lineEnd < 0 ? text.length : lineEnd).trim();
  // Before `end`, `else`, `and` or `option`, the statement belongs inside the block: indent it more.
  const inner = /^(end|else|and|option)\b/.test(current) ? indent + "  " : indent;
  return applyReplacements(text, [{ from: lineStart, to: lineStart, insert: `${inner}${statement}\n` }]);
}

function formatMessage(from: string, to: string, token: string, marker: "+" | "-" | "", label: string): string {
  const value = encodeMermaidText(label);
  return `${from}${token}${marker}${to}:${value ? ` ${value}` : ""}`;
}

/** Add a message `from → to`, inserted before the statement at `at` or appended at the end. */
export function addMessage(text: string, diagram: SequenceDiagram, from: string, to: string, label = "message", at: number | null = null, token = "->>"): string {
  return insertStatement(text, diagram, formatMessage(from, to, token, "", label), at);
}

export interface MessageFields {
  token: string;
  activate: boolean;
  deactivate: boolean;
  text: string;
}

/** Rewrite one message with changed fields; participant ids stay as written. */
export function updateMessage(text: string, m: Message, patch: Partial<MessageFields>): string {
  const fields: MessageFields = { token: m.arrow.token, activate: m.activate, deactivate: m.deactivate, text: m.text, ...patch };
  const from = text.slice(m.fromSpan.from, m.fromSpan.to);
  const to = text.slice(m.toSpan.from, m.toSpan.to);
  const marker = fields.activate ? "+" : fields.deactivate ? "-" : "";
  return applyReplacements(text, [{ ...m.span, insert: formatMessage(from, to, fields.token, marker, fields.text) }]);
}

/** Swap sender and receiver. */
export function reverseMessage(text: string, m: Message): string {
  const from = text.slice(m.fromSpan.from, m.fromSpan.to);
  const to = text.slice(m.toSpan.from, m.toSpan.to);
  return applyReplacements(text, [
    { ...m.fromSpan, insert: to },
    { ...m.toSpan, insert: from },
  ]);
}

export function deleteMessage(text: string, m: Message): string {
  return removeStatements(text, [m.span]);
}

/** Statements that can be moved up and down: messages, notes and activations. */
interface Movable {
  span: Span;
  container: string;
}

function listMovables(diagram: SequenceDiagram): (Movable | { span: null; container: string })[] {
  const messages = new Map(diagram.messages.map((m) => [m.id, m]));
  const notes = new Map(diagram.notes.map((n) => [n.id, n]));
  const stack: string[] = ["root"];
  const out: (Movable | { span: null; container: string })[] = [];
  for (const event of diagram.events) {
    const container = stack[stack.length - 1];
    if (event.type === "message") out.push({ span: messages.get(event.id)!.span, container });
    else if (event.type === "note") out.push({ span: notes.get(event.id)!.span, container });
    else if (event.type === "activate" || event.type === "deactivate") out.push({ span: event.span, container });
    else if (event.type === "block-start") {
      out.push({ span: null, container });
      stack.push(`${event.id}:0`);
    } else if (event.type === "branch") {
      stack[stack.length - 1] = `${event.id}:${event.index + 1}`;
      out.push({ span: null, container: stack[stack.length - 1] });
    } else stack.pop();
  }
  return out;
}

/** Swap a message or note with its neighbor above (`-1`) or below (`1`) in the same block. */
export function moveStatement(text: string, diagram: SequenceDiagram, span: Span, direction: -1 | 1): string {
  const items = listMovables(diagram);
  const index = items.findIndex((item) => item.span && item.span.from === span.from);
  if (index < 0) return text;
  const container = items[index].container;
  let j = index + direction;
  while (j >= 0 && j < items.length && items[j].container !== container) j += direction;
  const other = items[j];
  if (!other || !other.span) return text;
  const a = items[index].span!;
  const b = other.span;
  return applyReplacements(text, [
    { ...a, insert: text.slice(b.from, b.to) },
    { ...b, insert: text.slice(a.from, a.to) },
  ]);
}

/* ------------------------------------------------------------------ */
/* Notes                                                               */
/* ------------------------------------------------------------------ */

function formatNote(keyword: string, placement: NotePlacement, targets: string[], label: string): string {
  return `${keyword} ${placement} ${targets.join(",")}: ${encodeMermaidText(label)}`;
}

export function addNote(text: string, diagram: SequenceDiagram, targets: string[], placement: NotePlacement, label: string, at: number | null = null): string {
  return insertStatement(text, diagram, formatNote("Note", placement, targets, label), at);
}

export interface NoteFields {
  placement: NotePlacement;
  text: string;
}

/** Rewrite a note; empty text deletes it. */
export function updateNote(text: string, note: SequenceNote, patch: Partial<NoteFields>): string {
  const fields: NoteFields = { placement: note.placement, text: note.text, ...patch };
  if (!fields.text.trim()) return deleteNote(text, note);
  const keyword = text.slice(note.span.from, note.span.from + 4);
  const targets = fields.placement === "over" ? note.targets : note.targets.slice(0, 1);
  return applyReplacements(text, [{ ...note.span, insert: formatNote(keyword, fields.placement, targets, fields.text) }]);
}

export function deleteNote(text: string, note: SequenceNote): string {
  return removeStatements(text, [note.span]);
}

/* ------------------------------------------------------------------ */
/* Blocks and numbering                                                */
/* ------------------------------------------------------------------ */

export const BLOCK_CHOICES: { kind: BlockKind; label: string }[] = [
  { kind: "loop", label: "Loop" },
  { kind: "opt", label: "Optional (opt)" },
  { kind: "alt", label: "Alternatives (alt / else)" },
  { kind: "par", label: "Parallel (par / and)" },
  { kind: "critical", label: "Critical region" },
  { kind: "break", label: "Break" },
  { kind: "rect", label: "Highlight (rect)" },
];

/** Change a block's condition or description. */
export function updateBlockLabel(text: string, block: Block, label: string): string {
  const value = encodeMermaidText(label);
  if (block.labelSpan) {
    if (!value) return applyReplacements(text, [{ from: block.keywordSpan.to, to: block.labelSpan.to, insert: "" }]);
    return applyReplacements(text, [{ ...block.labelSpan, insert: value }]);
  }
  if (!value) return text;
  return applyReplacements(text, [{ from: block.keywordSpan.to, to: block.keywordSpan.to, insert: ` ${value}` }]);
}

/** Whether a block can become `kind` without breaking its branches (`else` only fits `alt`). */
export function checkCanSetBlockKind(block: Block, kind: BlockKind): boolean {
  if (!block.branches.length) return true;
  return BRANCH_KEYWORDS[kind] === BRANCH_KEYWORDS[block.kind];
}

export function setBlockKind(text: string, block: Block, kind: BlockKind): string {
  if (block.kind === kind || !checkCanSetBlockKind(block, kind)) return text;
  return applyReplacements(text, [{ ...block.keywordSpan, insert: kind }]);
}

/** Remove a block's frame (its opening, branch and `end` lines), keeping what is inside. */
export function unwrapBlock(text: string, block: Block): string {
  const spans = [block.startSpan, ...block.branches.map((b) => b.span)];
  if (block.endSpan) spans.push(block.endSpan);
  return removeStatements(text, spans);
}

/** Put a frame (`loop`, `opt`, ...) around one statement. */
export function wrapInBlock(text: string, span: Span, kind: BlockKind, label: string): string {
  const lineStart = getLineStart(text, span.from);
  const indent = getLineIndent(text, span.from);
  const value = encodeMermaidText(label);
  return applyReplacements(text, [
    { from: lineStart, to: lineStart, insert: `${indent}${kind}${value ? ` ${value}` : ""}\n  ` },
    { from: span.to, to: span.to, insert: `\n${indent}end` },
  ]);
}

/** Turn message numbering on or off. */
export function toggleAutonumber(text: string, diagram: SequenceDiagram): string {
  if (diagram.autonumber) return removeStatements(text, [diagram.autonumber.span]);
  return insertAfterHeader(text, diagram, ["autonumber"]);
}
