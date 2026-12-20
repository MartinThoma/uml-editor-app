/**
 * Helpers shared by the Mermaid parsers: splitting text into lines with
 * offsets, skipping front matter, and detecting the diagram type.
 */
import type { Span } from "../uml/model";

export interface Line {
  /** Offset of the first non-blank character. */
  from: number;
  /** Offset after the last non-blank character. */
  to: number;
  /** Trimmed text. */
  text: string;
  /** Leading whitespace. */
  indent: string;
}

/** Split text into lines that know where they are in the source. */
export function splitLines(source: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  while (start <= source.length) {
    let end = source.indexOf("\n", start);
    if (end < 0) end = source.length;
    const raw = source.slice(start, end).replace(/\r$/, "");
    const lead = raw.length - raw.trimStart().length;
    const text = raw.trim();
    lines.push({ from: start + lead, to: start + lead + text.length, text, indent: raw.slice(0, lead) });
    if (end === source.length) break;
    start = end + 1;
  }
  return lines;
}

/** Index of the first line after optional YAML front matter (`---` ... `---`). */
export function skipFrontMatter(lines: Line[]): number {
  let index = 0;
  while (index < lines.length && lines[index].text === "") index++;
  if (lines[index]?.text !== "---") return 0;
  let end = index + 1;
  while (end < lines.length && lines[end].text !== "---") end++;
  return end < lines.length ? end + 1 : 0;
}

/** A span from regular-expression match indices relative to `base`. */
export function createSpan(base: number, indices: [number, number] | undefined): Span {
  if (!indices) return { from: base, to: base };
  return { from: base + indices[0], to: base + indices[1] };
}

export type DiagramKind = "class" | "sequence" | "state" | "gantt";

/** Header line of each diagram type, as written for a new diagram. */
export const DIAGRAM_HEADERS: Record<DiagramKind, string> = {
  class: "classDiagram",
  sequence: "sequenceDiagram",
  state: "stateDiagram-v2",
  gantt: "gantt",
};

/** Matches the header of any supported diagram type. */
export const ANY_HEADER_RE = /^(classDiagram(-v2)?|sequenceDiagram|stateDiagram(-v2)?|gantt)$/;

/**
 * Which kind of diagram the text is, from its header. Text without a known
 * header is a class diagram (the parser then warns about the missing header).
 */
export function detectDiagramKind(text: string): DiagramKind {
  const lines = splitLines(text);
  for (let i = skipFrontMatter(lines); i < lines.length; i++) {
    const t = lines[i].text;
    if (!t || t.startsWith("%%") || t.startsWith("```")) continue;
    if (/^sequenceDiagram\b/.test(t)) return "sequence";
    if (/^stateDiagram(-v2)?\b/.test(t)) return "state";
    if (/^gantt\b/.test(t)) return "gantt";
    return "class";
  }
  return "class";
}

/** Text for display: `<br>` and `\n` become line breaks, entity codes like `#59;` become characters. */
export function decodeMermaidText(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/#(quot|amp|lt|gt|infin|nbsp);/g, (_, name: string) => ({ quot: '"', amp: "&", lt: "<", gt: ">", infin: "∞", nbsp: "\u00a0" })[name] ?? "");
}

/** Text for the source: line breaks become `<br/>`. */
export function encodeMermaidText(text: string): string {
  return text.trim().replace(/\r?\n/g, "<br/>");
}
