/**
 * Canvas edits of a state diagram, written back into the Mermaid text. New
 * statements go into the scope they belong to: the top level, or the body of
 * the composite state that contains them.
 */
import { encodeMermaidText } from "../common/source";
import { appendStatements, applyReplacements, createStatementRemoval, getLineIndent, getLineStart, getLineStatementSpan, removeStatements } from "../uml/edits";
import type { Span } from "../uml/model";
import { checkInside, type Description, type StateDiagram, type StateKind, type StateNode, type StateNote, type Transition } from "./model";

const HEADER = "stateDiagram-v2";
const RESERVED = new Set(["state", "note", "end", "direction", "class", "classDef", "style", "as", "left", "right", "of"]);

/** Whether `id` can be written as a state id that reads back the same. */
export function checkValidStateId(id: string): boolean {
  const trimmed = id.trim();
  return /^[\p{L}\p{N}_][\p{L}\p{N}_]*$/u.test(trimmed) && !RESERVED.has(trimmed);
}

/** A fresh id: `NewState`, `NewState2`, ... */
export function createUniqueStateId(diagram: StateDiagram, base = "NewState"): string {
  const taken = new Set(diagram.states.map((s) => s.key));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

function findNode(diagram: StateDiagram, key: string): StateNode | undefined {
  return diagram.states.find((s) => s.key === key);
}

/** Append statements to a scope: the end of the diagram, or the end of a composite's body. */
export function insertInScope(text: string, diagram: StateDiagram, parent: string | null, lines: string[]): string {
  const composite = parent ? findNode(diagram, parent)?.composite : null;
  if (!composite) return appendStatements(text, diagram.headerEnd, lines, HEADER);
  const indent = composite.indent;
  const block = lines.map((l) => indent + l.replace(/\n/g, `\n${indent}`)).join("\n");
  if (!text.slice(composite.innerFrom, composite.innerTo).includes("\n")) {
    // `state X {}` on one line: open it up.
    const outer = getLineIndent(text, composite.span.from);
    return applyReplacements(text, [{ from: composite.innerFrom, to: composite.innerTo, insert: `\n${block}\n${outer}` }]);
  }
  const closingLine = getLineStart(text, composite.innerTo);
  return applyReplacements(text, [{ from: closingLine, to: closingLine, insert: `${block}\n` }]);
}

/** Add a simple state (a bare id statement) at the top level or inside a composite. */
export function addState(text: string, diagram: StateDiagram, id: string, parent: string | null): string {
  return insertInScope(text, diagram, parent, [id]);
}

export function renameState(text: string, node: StateNode, newId: string): string {
  return applyReplacements(text, node.refs.map((span) => ({ ...span, insert: newId.trim() })));
}

/** Change the label of `state "Label" as Id`. */
export function updateStateLabel(text: string, node: StateNode, label: string): string {
  if (!node.labelSpan) return text;
  return applyReplacements(text, [{ ...node.labelSpan, insert: label.replace(/"/g, "'").replace(/\r?\n/g, " ").trim() }]);
}

/**
 * Set or clear the display label: changes `state "Label" as Id`, writes that
 * declaration (in place of a bare `Id` or `state Id`, or before the first
 * mention), or turns it back into `state Id`.
 */
export function setStateLabel(text: string, node: StateNode, label: string): string {
  const value = label.replace(/"/g, "'").replace(/\r?\n/g, " ").trim();
  if (node.labelSpan) {
    if (value) return updateStateLabel(text, node, value);
    // `state "Label" as Id` → `state Id`
    const quoteStart = node.labelSpan.from - 1;
    const rest = /^"\s+as\s+/.exec(text.slice(node.labelSpan.to));
    if (text[quoteStart] !== '"' || !rest) return text;
    return applyReplacements(text, [{ from: quoteStart, to: node.labelSpan.to + rest[0].length, insert: "" }]);
  }
  if (!value || node.kind === "start" || node.kind === "end") return text;
  const statement = `state "${value}" as ${node.name}`;
  const simple = node.declSpans.find((span) => /^(state\s+)?\S+$/.test(text.slice(span.from, span.to).trim()));
  if (simple) return applyReplacements(text, [{ ...simple, insert: statement }]);
  const first = Math.min(...node.refs.map((r) => r.from));
  const lineStart = getLineStart(text, first);
  return applyReplacements(text, [{ from: lineStart, to: lineStart, insert: `${getLineIndent(text, first)}${statement}\n` }]);
}

/** Add a description line (`Id : text`) after the state's other descriptions or declaration. */
export function addDescription(text: string, diagram: StateDiagram, node: StateNode, value: string): string {
  const line = `${node.name} : ${encodeMermaidText(value)}`;
  const anchor = node.descriptions.at(-1)?.statementSpan ?? (node.composite ? null : node.declSpans.at(-1)) ?? null;
  if (anchor) return applyReplacements(text, [{ from: anchor.to, to: anchor.to, insert: `\n${getLineIndent(text, anchor.from)}${line}` }]);
  return insertInScope(text, diagram, node.parent, [line]);
}

/** Replace a description's text; empty text deletes the line. */
export function updateDescription(text: string, description: Description, value: string): string {
  const encoded = encodeMermaidText(value);
  if (!encoded) return removeStatements(text, [description.statementSpan]);
  return applyReplacements(text, [{ ...description.span, insert: encoded }]);
}

export type EditableStateKind = "state" | "choice" | "fork" | "join";

/** Make a state a plain state or a choice, fork or join pseudo-state. */
export function setStateKind(text: string, node: StateNode, kind: EditableStateKind): string {
  if (node.kind === kind || node.kind === "start" || node.kind === "end" || node.composite) return text;
  if (node.kindSpan) {
    if (kind !== "state") return applyReplacements(text, [{ ...node.kindSpan, insert: `<<${kind}>>` }]);
    const before = text.slice(0, node.kindSpan.from);
    const space = before.length - before.trimEnd().length;
    return applyReplacements(text, [{ from: node.kindSpan.from - space, to: node.kindSpan.to, insert: "" }]);
  }
  // Mermaid takes a state's type from its first mention: declare it there, and drop plain declarations.
  const statement = `state ${node.name} <<${kind}>>`;
  const first = Math.min(...node.refs.map((r) => r.from));
  const simple = node.declSpans.filter((s) => /^(state\s+)?\S+$/.test(text.slice(s.from, s.to).trim()));
  const host = simple.find((s) => s.from <= first && first < s.to);
  const removals = simple.filter((s) => s !== host).map((s) => createStatementRemoval(text, s));
  if (host) return applyReplacements(text, [{ ...host, insert: statement }, ...removals]);
  const lineStart = getLineStart(text, first);
  return applyReplacements(text, [{ from: lineStart, to: lineStart, insert: `${getLineIndent(text, first)}${statement}\n` }, ...removals]);
}

/** Delete a state with its declarations, descriptions, transitions, notes and, for a composite, everything inside. */
export function deleteState(text: string, diagram: StateDiagram, node: StateNode): string {
  const removed = new Set(diagram.states.filter((s) => checkInside(diagram, s.key, node.key)).map((s) => s.key));
  const spans: Span[] = [];
  if (node.composite) spans.push(node.composite.span);
  for (const s of diagram.states) if (removed.has(s.key)) for (const ref of s.refs) spans.push(getLineStatementSpan(text, ref.from));
  for (const t of diagram.transitions) if (removed.has(t.from) || removed.has(t.to)) spans.push(t.span);
  for (const n of diagram.notes) if (removed.has(n.target)) spans.push(n.span);
  return removeStatements(text, spans);
}

/* ------------------------------------------------------------------ */
/* Transitions                                                         */
/* ------------------------------------------------------------------ */

/** The scope a transition between two states belongs to: their common composite, or the top level. */
function getCommonScope(diagram: StateDiagram, a: StateNode, b: StateNode): string | null {
  let scope = a.parent;
  while (scope && !checkInside(diagram, b.key, scope)) scope = findNode(diagram, scope)?.parent ?? null;
  return scope;
}

/** Add `from --> to` in the scope of both states. */
export function addTransition(text: string, diagram: StateDiagram, fromKey: string, toKey: string, label = ""): string {
  const from = findNode(diagram, fromKey);
  const to = findNode(diagram, toKey);
  if (!from || !to) return text;
  const value = encodeMermaidText(label);
  const statement = `${from.name} --> ${to.name}${value ? ` : ${value}` : ""}`;
  const scope = from.kind === "start" ? from.parent : to.kind === "end" ? to.parent : getCommonScope(diagram, from, to);
  return insertInScope(text, diagram, scope, [statement]);
}

/** Add `[*] --> X` (initial state) or `X --> [*]` (final state) in X's scope. */
export function addEndPoint(text: string, diagram: StateDiagram, node: StateNode, role: "start" | "end"): string {
  const statement = role === "start" ? `[*] --> ${node.name}` : `${node.name} --> [*]`;
  return insertInScope(text, diagram, node.parent, [statement]);
}

/** Set or clear a transition's label. */
export function updateTransitionLabel(text: string, t: Transition, label: string): string {
  const value = encodeMermaidText(label);
  if (t.labelSpan) {
    if (!value) {
      const between = text.slice(t.toSpan.to, t.labelSpan.from);
      const colon = between.lastIndexOf(":");
      const start = t.toSpan.to + (colon >= 0 ? between.slice(0, colon).trimEnd().length : 0);
      return applyReplacements(text, [{ from: start, to: t.labelSpan.to, insert: "" }]);
    }
    return applyReplacements(text, [{ ...t.labelSpan, insert: value }]);
  }
  if (!value) return text;
  return applyReplacements(text, [{ from: t.span.to, to: t.span.to, insert: ` : ${value}` }]);
}

/** Whether a transition can be reversed (not when it starts or ends at `[*]`). */
export function checkCanReverseTransition(diagram: StateDiagram, t: Transition): boolean {
  const kinds = [findNode(diagram, t.from)?.kind, findNode(diagram, t.to)?.kind];
  return !kinds.includes("start") && !kinds.includes("end");
}

export function reverseTransition(text: string, t: Transition): string {
  const from = text.slice(t.fromSpan.from, t.fromSpan.to);
  const to = text.slice(t.toSpan.from, t.toSpan.to);
  return applyReplacements(text, [
    { ...t.fromSpan, insert: to },
    { ...t.toSpan, insert: from },
  ]);
}

export function deleteTransition(text: string, t: Transition): string {
  return removeStatements(text, [t.span]);
}

/* ------------------------------------------------------------------ */
/* Notes                                                               */
/* ------------------------------------------------------------------ */

/** A note statement: one line, or a `note … end note` block when the text has line breaks. */
function formatNote(side: "left" | "right", target: string, value: string, indent: string): string {
  const clean = value.trim();
  if (!clean.includes("\n")) return `note ${side} of ${target} : ${clean}`;
  const body = clean.split(/\r?\n/).map((l) => `${indent}  ${l.trim()}`).join("\n");
  return `note ${side} of ${target}\n${body}\n${indent}end note`;
}

export function addNote(text: string, diagram: StateDiagram, node: StateNode, side: "left" | "right", value: string): string {
  // `insertInScope` indents continuation lines itself, so the body is written without the scope's indentation.
  return insertInScope(text, diagram, node.parent, [formatNote(side, node.name, value, "")]);
}

export interface StateNoteFields {
  side: "left" | "right";
  text: string;
}

/** Rewrite a note; empty text deletes it. */
export function updateNote(text: string, diagram: StateDiagram, note: StateNote, patch: Partial<StateNoteFields>): string {
  const fields: StateNoteFields = { side: note.side, text: note.text, ...patch };
  if (!fields.text.trim()) return deleteNote(text, note);
  const target = findNode(diagram, note.target)?.name ?? note.target;
  return applyReplacements(text, [{ ...note.span, insert: formatNote(fields.side, target, fields.text, getLineIndent(text, note.span.from)) }]);
}

export function deleteNote(text: string, note: StateNote): string {
  return removeStatements(text, [note.span]);
}

export type { StateKind };
