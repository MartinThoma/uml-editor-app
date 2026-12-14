/**
 * The diagram model produced by the parser. Every piece that canvas edits can
 * change carries the source span it came from, so write-back edits the text
 * surgically instead of re-printing it.
 */

/** A half-open character range `[from, to)` in the source text. */
export interface Span {
  from: number;
  to: number;
}

export type Visibility = "+" | "-" | "#" | "~" | "";

export interface Member {
  /** The member text as written, without the classifier suffix (`$` or `*`). */
  text: string;
  kind: "attribute" | "method";
  visibility: Visibility;
  isStatic: boolean;
  isAbstract: boolean;
  /** Span of the full member text in the source (including any classifier). */
  span: Span;
  /** Span of the whole statement that defines it (a body line or a `Class : member` line). */
  statementSpan: Span;
  /** Whether the member sits inside a `class X { ... }` body. */
  inBody: boolean;
}

/** A place in the text where a class's name is written. */
export interface NameRef {
  span: Span;
}

export interface ClassBody {
  /** Span from `{` to `}` inclusive. */
  span: Span;
  /** Offset right after `{`. */
  innerFrom: number;
  /** Offset of `}`. */
  innerTo: number;
  /** Indentation used by body lines (detected, or two spaces). */
  indent: string;
}

export interface ClassDef {
  name: string;
  /** Display label from `class Name["Label"]`, if any. */
  label: string | null;
  /** Generic parameter from `class Name~T~`, if any. */
  generic: string | null;
  /** Annotation such as `interface`, `abstract`, `enumeration`, `service`. */
  stereotype: string | null;
  members: Member[];
  /** Every place the name is written (declarations, relations, member lines, notes). */
  refs: NameRef[];
  /** Span of the first `class Name ...` statement (including its body), if declared. */
  declSpan: Span | null;
  body: ClassBody | null;
  /** Where the effective stereotype's name is written (the `x` of `<<x>>`). */
  stereotypeSpan: Span | null;
  /** The `<<x>>` line inside the body, if the stereotype is written there. */
  bodyStereotypeStatement: Span | null;
  /** Statement spans of `<<x>> Name` annotation lines for this class. */
  annotationStatements: Span[];
  /** Namespace the class was declared in, if any. */
  namespace: string | null;
}

/** What is drawn at one end of a relation line. */
export type EndKind = "none" | "triangle" | "arrow" | "diamond-filled" | "diamond-hollow" | "lollipop";

export interface Relation {
  /** Stable id within one parse: `<from>|<to>|<occurrence>`. */
  id: string;
  from: string;
  to: string;
  fromEnd: EndKind;
  toEnd: EndKind;
  dashed: boolean;
  /** Where the two class names are written in this statement. */
  fromSpan: Span;
  toSpan: Span;
  fromCardinality: string | null;
  toCardinality: string | null;
  label: string | null;
  /** The whole statement (without trailing comment or newline). */
  span: Span;
}

export interface Note {
  /** Stable id: `note:<class or empty>:<index among the notes for that class>`. */
  id: string;
  text: string;
  forClass: string | null;
  span: Span;
}

export type Direction = "TB" | "BT" | "LR" | "RL";

export interface Diagnostic {
  from: number;
  to: number;
  severity: "error" | "warning";
  message: string;
}

export interface Diagram {
  /** Classes in order of first appearance. */
  classes: ClassDef[];
  relations: Relation[];
  notes: Note[];
  direction: Direction;
  diagnostics: Diagnostic[];
  /** Offset of the `classDiagram` header line end, or -1 if missing. */
  headerEnd: number;
}

export type ClassKind = "class" | "abstract" | "interface" | "enumeration";

/** Map a stereotype to the kind offered in the UI. */
export function getClassKind(stereotype: string | null): ClassKind {
  const s = (stereotype ?? "").trim().toLowerCase();
  if (s === "interface") return "interface";
  if (s === "abstract") return "abstract";
  if (s === "enumeration" || s === "enum") return "enumeration";
  return "class";
}

/** The stereotype written for a kind (null for a plain class). */
export function getStereotypeForKind(kind: ClassKind): string | null {
  return kind === "class" ? null : kind;
}

/** Mermaid writes generics as `~T~`; show them as `<T>`. */
export function formatGenerics(text: string): string {
  return text.replace(/~([^~]*)~/g, "<$1>");
}

/** Text shown for a class header: label, or name with generic. */
export function getClassTitle(cls: ClassDef): string {
  if (cls.label) return cls.label;
  return cls.generic ? `${cls.name}<${formatGenerics(cls.generic)}>` : cls.name;
}

/**
 * Text shown for a member. Methods are shown as `name(args) : Return`, as
 * Mermaid does; attributes as written.
 */
export function formatMemberText(member: Member): string {
  const text = formatGenerics(member.text.trim());
  if (member.kind !== "method") return text;
  const close = text.lastIndexOf(")");
  if (close < 0) return text;
  const head = text.slice(0, close + 1);
  const ret = text.slice(close + 1).trim();
  if (!ret) return head;
  return `${head} : ${ret.replace(/^:\s*/, "")}`;
}
