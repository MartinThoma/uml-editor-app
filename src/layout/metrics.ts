/**
 * Box metrics for classes and notes. Text is measured with a canvas in the
 * diagram font, so boxes fit their text on screen and in exports (which embed
 * the same font).
 */
import { formatMemberText, getClassKind, getClassTitle, type ClassDef, type Member, type Note } from "../uml/model";

export const DIAGRAM_FONT_FAMILY = '"Inter Variable", Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
export const TITLE_FONT = `600 14px ${DIAGRAM_FONT_FAMILY}`;
export const STEREOTYPE_FONT = `400 12px ${DIAGRAM_FONT_FAMILY}`;
export const MEMBER_FONT = `400 13px ${DIAGRAM_FONT_FAMILY}`;
export const NOTE_FONT = `400 12.5px ${DIAGRAM_FONT_FAMILY}`;
export const EDGE_FONT = `400 12px ${DIAGRAM_FONT_FAMILY}`;

export const PAD_X = 12;
export const HEADER_PAD_Y = 8;
export const TITLE_LINE = 20;
export const STEREOTYPE_LINE = 16;
export const MEMBER_LINE = 20;
export const SECTION_PAD_Y = 5;
export const EMPTY_SECTION = 10;
export const MIN_CLASS_WIDTH = 120;
export const NOTE_PAD = 10;
export const NOTE_LINE = 17;
export const NOTE_FOLD = 10;
export const NOTE_MAX_WIDTH = 240;

let context: CanvasRenderingContext2D | null | undefined;

/** Width of `text` in a CSS font. Falls back to an estimate where canvas is missing (tests). */
export function measureTextWidth(text: string, font: string): number {
  if (context === undefined) {
    try {
      context = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
    } catch {
      context = null;
    }
  }
  if (!context) {
    const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 13);
    return text.length * size * 0.58;
  }
  context.font = font;
  return context.measureText(text).width;
}

export interface Section {
  /** Offset of the section's top edge from the box top. */
  top: number;
  height: number;
  members: { member: Member; index: number; text: string; baseline: number }[];
}

export interface ClassBox {
  kind: "class";
  id: string;
  width: number;
  height: number;
  title: string;
  stereotype: string | null;
  italicTitle: boolean;
  headerHeight: number;
  /** Baselines relative to the box top. */
  stereotypeBaseline: number;
  titleBaseline: number;
  sections: Section[];
}

export interface NoteBox {
  kind: "note";
  id: string;
  width: number;
  height: number;
  lines: string[];
}

export type ShapeBox = ClassBox | NoteBox;

/** Compute the size and inner layout of a class box. */
export function createClassBox(cls: ClassDef): ClassBox {
  const kind = getClassKind(cls.stereotype);
  const title = getClassTitle(cls);
  const stereotype = cls.stereotype ? `«${cls.stereotype}»` : null;
  const withIndex = cls.members.map((member, index) => ({ member, index, text: formatMemberText(member) }));
  const attributes = withIndex.filter((m) => m.member.kind === "attribute");
  const methods = withIndex.filter((m) => m.member.kind === "method");

  let width = Math.max(MIN_CLASS_WIDTH, measureTextWidth(title, TITLE_FONT) + PAD_X * 2);
  if (stereotype) width = Math.max(width, measureTextWidth(stereotype, STEREOTYPE_FONT) + PAD_X * 2);
  for (const m of withIndex) width = Math.max(width, measureTextWidth(m.text, MEMBER_FONT) + PAD_X * 2);
  width = Math.ceil(width);

  const stereotypeHeight = stereotype ? STEREOTYPE_LINE : 0;
  const headerHeight = HEADER_PAD_Y * 2 + stereotypeHeight + TITLE_LINE;
  const stereotypeBaseline = HEADER_PAD_Y + 12;
  const titleBaseline = HEADER_PAD_Y + stereotypeHeight + 15;

  // UML allows suppressing empty compartments: interfaces and enumerations show only what they have.
  const showEmpty = kind === "class" || kind === "abstract";
  const groups = [attributes, methods].filter((group) => group.length > 0 || showEmpty);
  const sections: Section[] = [];
  let top = headerHeight;
  for (const group of groups) {
    const height = group.length ? SECTION_PAD_Y * 2 + group.length * MEMBER_LINE : EMPTY_SECTION;
    sections.push({
      top,
      height,
      members: group.map((m, i) => ({ ...m, baseline: top + SECTION_PAD_Y + i * MEMBER_LINE + 14 })),
    });
    top += height;
  }

  return {
    kind: "class",
    id: cls.name,
    width,
    height: top,
    title,
    stereotype,
    italicTitle: kind === "abstract",
    headerHeight,
    stereotypeBaseline,
    titleBaseline,
    sections,
  };
}

/** Wrap note text into lines no wider than the note's maximum width. */
export function wrapNoteText(text: string): string[] {
  const lines: string[] = [];
  const limit = NOTE_MAX_WIDTH - NOTE_PAD * 2;
  for (const paragraph of text.split("\n")) {
    let current = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = current ? `${current} ${word}` : word;
      if (current && measureTextWidth(candidate, NOTE_FONT) > limit) {
        lines.push(current);
        current = word;
      } else current = candidate;
    }
    lines.push(current);
  }
  return lines;
}

export function createNoteBox(note: Note): NoteBox {
  const lines = wrapNoteText(note.text);
  const width = Math.ceil(Math.max(60, ...lines.map((l) => measureTextWidth(l, NOTE_FONT) + NOTE_PAD * 2 + NOTE_FOLD / 2)));
  return { kind: "note", id: note.id, width, height: NOTE_PAD * 2 + lines.length * NOTE_LINE, lines };
}
