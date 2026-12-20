/**
 * Model of a Mermaid state diagram (`stateDiagram-v2`). (The folder is not
 * called `state` because `src/state` holds the document state.)
 */
import type { Diagnostic, Direction, Span } from "../uml/model";

export type StateKind = "state" | "choice" | "fork" | "join" | "start" | "end";

export interface Description {
  text: string;
  /** The text after the colon. */
  span: Span;
  /** The whole `Id : text` statement. */
  statementSpan: Span;
}

export interface CompositeBody {
  /** From the `state X {` statement to its closing `}`. */
  span: Span;
  /** Offset right after `{` and of the closing `}`. */
  innerFrom: number;
  innerTo: number;
  /** Indentation of statements inside. */
  indent: string;
  /** Number of concurrent regions (separated by `--`). */
  regions: number;
}

export interface StateNode {
  /**
   * Key used for selection and positions: the state id, or for `[*]` the
   * scope and role (`[*]start`, `Parent/[*]end`, `Parent/1/[*]start`).
   */
  key: string;
  /** The id as written (`[*]` for start and end points). */
  name: string;
  kind: StateKind;
  /** Display text from `state "Text" as Id`. */
  label: string | null;
  labelSpan: Span | null;
  descriptions: Description[];
  /** Every place the id is written. */
  refs: Span[];
  /** Statements that only declare the state (`Id`, `state Id`, `state "x" as Id`, `state Id <<choice>>`). */
  declSpans: Span[];
  /** `<<choice>>`, `<<fork>>` or `<<join>>` as written. */
  kindSpan: Span | null;
  /** Key of the composite state this one is inside, or null at the top level. */
  parent: string | null;
  composite: CompositeBody | null;
}

export interface Transition {
  /** `t<n>`: the n-th transition in the text. */
  id: string;
  from: string;
  to: string;
  fromSpan: Span;
  toSpan: Span;
  label: string | null;
  labelSpan: Span | null;
  span: Span;
  parent: string | null;
}

export interface StateNote {
  /** `note:<state>:<n>`: the n-th note for that state, so editing the text keeps the id. */
  id: string;
  target: string;
  side: "left" | "right";
  text: string;
  span: Span;
}

export interface StateDiagram {
  kind: "state";
  /** In order of first mention. */
  states: StateNode[];
  transitions: Transition[];
  notes: StateNote[];
  direction: Direction;
  diagnostics: Diagnostic[];
  /** Offset of the header line end, or -1 if missing. */
  headerEnd: number;
}

/** Text in the box's title: the label, a lone description (as Mermaid draws it), or the id. */
export function getStateTitle(node: StateNode): string {
  if (node.label) return node.label;
  if (node.descriptions.length === 1 && !node.composite) return node.descriptions[0].text;
  return node.name;
}

/** Description lines below the title (none when a lone description is the title). */
export function getStateBodyLines(node: StateNode): string[] {
  if (!node.label && node.descriptions.length === 1 && !node.composite) return [];
  if (node.composite) return [];
  return node.descriptions.map((d) => d.text);
}

/** The title of a composite: its label, or its first description, or its id. */
export function getCompositeTitle(node: StateNode): string {
  return node.label ?? node.descriptions[0]?.text ?? node.name;
}

export function findState(diagram: StateDiagram, key: string): StateNode | undefined {
  return diagram.states.find((s) => s.key === key);
}

/** Whether `key` is `ancestor` or inside it. */
export function checkInside(diagram: StateDiagram, key: string, ancestor: string): boolean {
  let current: string | null = key;
  const byKey = new Map(diagram.states.map((s) => [s.key, s]));
  while (current) {
    if (current === ancestor) return true;
    current = byKey.get(current)?.parent ?? null;
  }
  return false;
}
