/**
 * Canvas edits written back into the Mermaid text. Each function takes the
 * current text and the diagram parsed from it and returns new text. Only the
 * statements involved change; comments, blank lines and formatting elsewhere
 * stay as they are.
 */
import {
  getClassKind,
  getStereotypeForKind,
  type ClassDef,
  type ClassKind,
  type Diagram,
  type EndKind,
  type Member,
  type Note,
  type Relation,
  type Span,
} from "./model";
import { ANY_HEADER_RE } from "../common/source";

interface Replacement {
  from: number;
  to: number;
  insert: string;
}

/** Apply non-overlapping replacements (any order). */
export function applyReplacements(text: string, replacements: Replacement[]): string {
  const sorted = [...replacements].sort((a, b) => b.from - a.from || b.to - a.to);
  let out = text;
  for (const r of sorted) out = out.slice(0, r.from) + r.insert + out.slice(r.to);
  return out;
}

const PLAIN_NAME_RE = /^[\p{L}\p{N}_][\p{L}\p{N}_-]*$/u;

/** Write a class name so the parser reads it back (backticks when needed). */
export function formatClassName(name: string): string {
  return PLAIN_NAME_RE.test(name) ? name : "`" + name.replace(/`/g, "") + "`";
}

/** Whether a name can be used for a class. */
export function checkValidClassName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && !/[`\n{}"]/.test(trimmed);
}

export function getLineStart(text: string, offset: number): number {
  return text.lastIndexOf("\n", offset - 1) + 1;
}

/** The trimmed line around an offset, as a statement span. */
export function getLineStatementSpan(text: string, offset: number): Span {
  const start = getLineStart(text, offset);
  let end = text.indexOf("\n", offset);
  if (end < 0) end = text.length;
  const line = text.slice(start, end);
  const lead = line.length - line.trimStart().length;
  return { from: start + lead, to: start + line.trimEnd().length };
}

export function getLineIndent(text: string, offset: number): string {
  const start = getLineStart(text, offset);
  return /^[ \t]*/.exec(text.slice(start))![0];
}

/**
 * A replacement that deletes a statement. When the statement is alone on its
 * line, the whole line (with its newline) goes.
 */
export function createStatementRemoval(text: string, span: Span): Replacement {
  const lineStart = getLineStart(text, span.from);
  let lineEnd = text.indexOf("\n", span.to);
  if (lineEnd < 0) lineEnd = text.length;
  const aloneOnLine = text.slice(lineStart, span.from).trim() === "" && text.slice(span.to, lineEnd).trim() === "";
  if (!aloneOnLine) return { from: span.from, to: span.to, insert: "" };
  if (lineEnd < text.length) return { from: lineStart, to: lineEnd + 1, insert: "" };
  // Last line: take the newline before it instead.
  return { from: Math.max(0, lineStart - 1), to: lineEnd, insert: "" };
}

export function removeStatements(text: string, spans: Span[]): string {
  const unique = new Map<string, Span>();
  for (const span of spans) unique.set(`${span.from}:${span.to}`, span);
  // Drop spans contained in another (a member line inside a removed class body).
  const list = [...unique.values()].filter((s) => ![...unique.values()].some((o) => o !== s && o.from <= s.from && o.to >= s.to));
  return applyReplacements(text, list.map((span) => createStatementRemoval(text, span)));
}

/** Indentation used by top-level statements (that of the last one, or two spaces after the header). */
export function detectStatementIndent(text: string): string {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith("```") || trimmed === "---") continue;
    if (ANY_HEADER_RE.test(trimmed)) return lines[i].match(/^[ \t]*/)![0] + "  ";
    return lines[i].match(/^[ \t]*/)![0];
  }
  return "";
}

/** Append statements at the end (before a closing Markdown fence), adding the header to empty text. */
function appendLines(text: string, diagram: Diagram, lines: string[]): string {
  return appendStatements(text, diagram.headerEnd, lines, "classDiagram");
}

/**
 * Append statements at the end of the diagram (before a closing Markdown
 * fence) with the indentation of the last statement. Empty text without a
 * header gets `header` first.
 */
export function appendStatements(text: string, headerEnd: number, lines: string[], header: string): string {
  let head = text;
  let tail = "";
  if (headerEnd < 0 && head.trim() === "") head = `${header}\n`;
  const fence = /\n([ \t]*```[ \t]*\n?\s*)$/.exec(head);
  if (fence && head.trimStart().startsWith("```")) {
    tail = head.slice(fence.index + 1);
    head = head.slice(0, fence.index + 1);
  }
  if (head.length && !head.endsWith("\n")) head += "\n";
  const indent = detectStatementIndent(head);
  const block = lines.map((l) => indent + l.replace(/\n/g, "\n" + indent)).join("\n") + "\n";
  return head + block + tail;
}

export function findClass(diagram: Diagram, name: string): ClassDef | undefined {
  return diagram.classes.find((c) => c.name === name);
}

/** Pick a fresh class name: `NewClass`, `NewClass2`, ... */
export function createUniqueClassName(diagram: Diagram, base = "NewClass"): string {
  const taken = new Set(diagram.classes.map((c) => c.name));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

export function addClass(text: string, diagram: Diagram, name: string, kind: ClassKind = "class"): string {
  const stereotype = getStereotypeForKind(kind);
  const decl = stereotype ? `class ${formatClassName(name)} {\n  <<${stereotype}>>\n}` : `class ${formatClassName(name)}`;
  return appendLines(text, diagram, [decl]);
}

export function renameClass(text: string, cls: ClassDef, newName: string): string {
  const written = formatClassName(newName.trim());
  return applyReplacements(text, cls.refs.map((ref) => ({ ...ref.span, insert: written })));
}

/** Change the kind (plain, abstract, interface, enumeration) through its `<<stereotype>>`. */
export function setClassKind(text: string, diagram: Diagram, cls: ClassDef, kind: ClassKind): string {
  if (getClassKind(cls.stereotype) === kind) return text;
  const stereotype = getStereotypeForKind(kind);
  if (!stereotype) {
    const spans = [...cls.annotationStatements];
    if (cls.bodyStereotypeStatement) spans.push(cls.bodyStereotypeStatement);
    return removeStatements(text, spans);
  }
  if (cls.stereotypeSpan) return applyReplacements(text, [{ ...cls.stereotypeSpan, insert: stereotype }]);
  if (cls.body) {
    const indent = cls.body.indent;
    return applyReplacements(text, [{ from: cls.body.innerFrom, to: cls.body.innerFrom, insert: `\n${indent}<<${stereotype}>>` }]);
  }
  if (cls.declSpan) {
    const indent = getLineIndent(text, cls.declSpan.from);
    return applyReplacements(text, [{ from: cls.declSpan.to, to: cls.declSpan.to, insert: `\n${indent}<<${stereotype}>> ${formatClassName(cls.name)}` }]);
  }
  return appendLines(text, diagram, [`<<${stereotype}>> ${formatClassName(cls.name)}`]);
}

/** The member text exactly as written in the source (including `$` or `*`). */
export function getMemberSource(text: string, member: Member): string {
  return text.slice(member.span.from, member.span.to);
}

/** Add an attribute or method. Attributes go after the last attribute, methods at the end. */
export function addMember(text: string, diagram: Diagram, cls: ClassDef, memberText: string): string {
  const line = memberText.trim();
  const isMethod = line.includes("(");
  const body = cls.body;
  if (body && text.slice(body.innerFrom, body.innerTo).includes("\n")) {
    const inBody = cls.members.filter((m) => m.inBody && m.statementSpan.from > body.innerFrom && m.statementSpan.to <= body.innerTo);
    const attributes = inBody.filter((m) => m.kind === "attribute");
    let anchor: number;
    if (isMethod && inBody.length) anchor = inBody[inBody.length - 1].statementSpan.to;
    else if (!isMethod && attributes.length) anchor = attributes[attributes.length - 1].statementSpan.to;
    else if (cls.bodyStereotypeStatement) anchor = cls.bodyStereotypeStatement.to;
    else anchor = body.innerFrom;
    return applyReplacements(text, [{ from: anchor, to: anchor, insert: `\n${body.indent}${line}` }]);
  }
  if (body) {
    // `class X {}` on one line: open it up.
    const indent = getLineIndent(text, body.span.from);
    return applyReplacements(text, [{ ...body.span, insert: `{\n${indent}  ${line}\n${indent}}` }]);
  }
  if (cls.declSpan) {
    const indent = getLineIndent(text, cls.declSpan.from);
    return applyReplacements(text, [{ from: cls.declSpan.to, to: cls.declSpan.to, insert: ` {\n${indent}  ${line}\n${indent}}` }]);
  }
  return appendLines(text, diagram, [`class ${formatClassName(cls.name)} {\n  ${line}\n}`]);
}

/** Replace a member's text; empty text deletes it. */
export function updateMember(text: string, member: Member, memberText: string): string {
  const line = memberText.trim();
  if (!line) return deleteMember(text, member);
  return applyReplacements(text, [{ ...member.span, insert: line }]);
}

export function deleteMember(text: string, member: Member): string {
  return removeStatements(text, [member.statementSpan]);
}

/** Delete a class with everything that mentions it: members, annotations, relations and notes. */
export function deleteClass(text: string, diagram: Diagram, cls: ClassDef): string {
  const spans: Span[] = [];
  if (cls.declSpan) spans.push(cls.declSpan);
  spans.push(...cls.annotationStatements);
  for (const m of cls.members) if (!m.inBody) spans.push(m.statementSpan);
  for (const r of diagram.relations) if (r.from === cls.name || r.to === cls.name) spans.push(r.span);
  for (const n of diagram.notes) if (n.forClass === cls.name) spans.push(n.span);
  // Any remaining reference to this class sits in a statement removed above.
  return removeStatements(text, spans);
}

/* ------------------------------------------------------------------ */
/* Relations                                                           */
/* ------------------------------------------------------------------ */

export type RelationType =
  | "association"
  | "inheritance"
  | "realization"
  | "composition"
  | "aggregation"
  | "dependency"
  | "link"
  | "dashed-link";

export interface RelationTypeInfo {
  type: RelationType;
  label: string;
  end: EndKind;
  dashed: boolean;
  /** How the relation reads from the plain end to the decorated end. */
  hint: string;
}

export const RELATION_TYPES: RelationTypeInfo[] = [
  { type: "association", label: "Association", end: "arrow", dashed: false, hint: "uses / knows" },
  { type: "inheritance", label: "Inheritance", end: "triangle", dashed: false, hint: "extends" },
  { type: "realization", label: "Realization", end: "triangle", dashed: true, hint: "implements" },
  { type: "composition", label: "Composition", end: "diamond-filled", dashed: false, hint: "is part of (owned)" },
  { type: "aggregation", label: "Aggregation", end: "diamond-hollow", dashed: false, hint: "is part of (shared)" },
  { type: "dependency", label: "Dependency", end: "arrow", dashed: true, hint: "depends on" },
  { type: "link", label: "Link", end: "none", dashed: false, hint: "is linked to" },
  { type: "dashed-link", label: "Dashed link", end: "none", dashed: true, hint: "is linked to" },
];

/** The decorated end of a relation (`to` when both or neither are decorated). */
export function getDecoratedSide(rel: Pick<Relation, "fromEnd" | "toEnd">): "from" | "to" {
  return rel.fromEnd !== "none" && rel.toEnd === "none" ? "from" : "to";
}

/** Classify a relation for the UI. */
export function getRelationType(rel: Pick<Relation, "fromEnd" | "toEnd" | "dashed">): RelationType {
  const end = getDecoratedSide(rel) === "from" ? rel.fromEnd : rel.toEnd;
  const match = RELATION_TYPES.find((t) => t.end === end && t.dashed === rel.dashed);
  if (match) return match.type;
  if (end === "triangle") return "inheritance";
  if (end === "lollipop") return rel.dashed ? "dashed-link" : "link";
  return rel.dashed ? "dependency" : "association";
}

const LEFT_TOKENS: Record<EndKind, string> = { none: "", triangle: "<|", arrow: "<", "diamond-filled": "*", "diamond-hollow": "o", lollipop: "()" };
const RIGHT_TOKENS: Record<EndKind, string> = { none: "", triangle: "|>", arrow: ">", "diamond-filled": "*", "diamond-hollow": "o", lollipop: "()" };

/** Mermaid operator for two ends and a line style, e.g. `<|--` or `..>`. */
export function formatOperator(fromEnd: EndKind, toEnd: EndKind, dashed: boolean): string {
  return LEFT_TOKENS[fromEnd] + (dashed ? ".." : "--") + RIGHT_TOKENS[toEnd];
}

export interface RelationFields {
  fromEnd: EndKind;
  toEnd: EndKind;
  dashed: boolean;
  fromCardinality: string | null;
  toCardinality: string | null;
  label: string | null;
}

function formatRelation(fromName: string, toName: string, fields: RelationFields): string {
  const clean = (value: string | null): string | null => {
    const v = (value ?? "").replace(/"/g, "'").trim();
    return v ? v : null;
  };
  const fromCard = clean(fields.fromCardinality);
  const toCard = clean(fields.toCardinality);
  const label = (fields.label ?? "").replace(/\n/g, " ").trim();
  return [
    fromName,
    fromCard !== null ? `"${fromCard}"` : null,
    formatOperator(fields.fromEnd, fields.toEnd, fields.dashed),
    toCard !== null ? `"${toCard}"` : null,
    toName,
  ]
    .filter((p) => p !== null)
    .join(" ") + (label ? ` : ${label}` : "");
}

/** Add a relation `from → to` with the decoration of `type` at the `to` end. */
export function addRelation(text: string, diagram: Diagram, from: string, to: string, type: RelationType = "association"): string {
  const info = RELATION_TYPES.find((t) => t.type === type)!;
  const statement = formatRelation(formatClassName(from), formatClassName(to), {
    fromEnd: "none",
    toEnd: info.end,
    dashed: info.dashed,
    fromCardinality: null,
    toCardinality: null,
    label: null,
  });
  return appendLines(text, diagram, [statement]);
}

/** Rewrite one relation statement with changed fields. Class names stay as written. */
export function updateRelation(text: string, rel: Relation, patch: Partial<RelationFields>): string {
  const fields: RelationFields = {
    fromEnd: rel.fromEnd,
    toEnd: rel.toEnd,
    dashed: rel.dashed,
    fromCardinality: rel.fromCardinality,
    toCardinality: rel.toCardinality,
    label: rel.label,
    ...patch,
  };
  const fromName = text.slice(rel.fromSpan.from, rel.fromSpan.to);
  const toName = text.slice(rel.toSpan.from, rel.toSpan.to);
  return applyReplacements(text, [{ ...rel.span, insert: formatRelation(fromName, toName, fields) }]);
}

/** Change the relation type, keeping the decoration on the side it was on. */
export function setRelationType(text: string, rel: Relation, type: RelationType): string {
  const info = RELATION_TYPES.find((t) => t.type === type)!;
  const side = getDecoratedSide(rel);
  return updateRelation(text, rel, {
    fromEnd: side === "from" ? info.end : "none",
    toEnd: side === "to" ? info.end : "none",
    dashed: info.dashed,
  });
}

/** Move the decorations to the opposite ends (A --|> B becomes A <|-- B). */
export function swapRelationEnds(text: string, rel: Relation): string {
  return updateRelation(text, rel, {
    fromEnd: rel.toEnd,
    toEnd: rel.fromEnd,
    fromCardinality: rel.toCardinality,
    toCardinality: rel.fromCardinality,
  });
}

export function deleteRelation(text: string, rel: Relation): string {
  return removeStatements(text, [rel.span]);
}

/* ------------------------------------------------------------------ */
/* Notes                                                               */
/* ------------------------------------------------------------------ */

function formatNoteText(noteText: string): string {
  return noteText.replace(/"/g, "'").replace(/\r?\n/g, "\\n");
}

export function addNote(text: string, diagram: Diagram, noteText: string, forClass: string | null): string {
  const target = forClass ? `for ${formatClassName(forClass)} ` : "";
  return appendLines(text, diagram, [`note ${target}"${formatNoteText(noteText)}"`]);
}

export function updateNote(text: string, note: Note, noteText: string): string {
  if (!noteText.trim()) return deleteNote(text, note);
  const target = note.forClass ? `for ${formatClassName(note.forClass)} ` : "";
  return applyReplacements(text, [{ ...note.span, insert: `note ${target}"${formatNoteText(noteText.trim())}"` }]);
}

export function deleteNote(text: string, note: Note): string {
  return removeStatements(text, [note.span]);
}
