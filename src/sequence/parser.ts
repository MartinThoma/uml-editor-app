/**
 * Parser for Mermaid sequence diagrams (`sequenceDiagram`).
 *
 * Line oriented like the class parser: a line it cannot read is an error and
 * skipped, valid Mermaid that this editor does not draw is a warning, and the
 * rest still renders.
 */
import { createSpan, decodeMermaidText, skipFrontMatter, splitLines, type Line } from "../common/source";
import type { Diagnostic, Span } from "../uml/model";
import {
  ARROWS,
  BRANCH_KEYWORDS,
  type Block,
  type BlockKind,
  type Message,
  type Participant,
  type ParticipantKind,
  type SequenceDiagram,
  type SequenceEvent,
  type SequenceNote,
} from "./model";

/** A participant id: no line breaks, commas, colons, semicolons, angle brackets; no leading or trailing blank, `+` or `-`. */
const ID = String.raw`[^\s,:;<>+\-@](?:[^,:;<>@\n]*?[^\s,:;<>+\-@])??`;
const ARROW_ALTERNATION = ARROWS.map((a) => a.token.replace(/[()|*+?.\\[\]{}^$]/g, "\\$&")).join("|");

const DECLARATION_RE = new RegExp(
  String.raw`^(create\s+)?(participant|actor)\s+(${ID})(\s*@\{(.*)\})?(?:\s+as\s+(.+?))?\s*$`,
  "du",
);
const MESSAGE_RE = new RegExp(String.raw`^(${ID})\s*(${ARROW_ALTERNATION})\s*([+-])?\s*(${ID})\s*(?::(.*))?$`, "du");
const NOTE_RE = new RegExp(String.raw`^note\s+(left\s+of|right\s+of|over)\s+(${ID})(?:\s*,\s*(${ID}))?\s*:(.*)$`, "diu");
const BLOCK_RE = /^(loop|alt|opt|par|critical|break|rect)(?:\s+(.*?))?\s*$/d;
const BRANCH_RE = /^(else|and|option)(?:\s+(.*?))?\s*$/d;
const ACTIVATION_RE = new RegExp(String.raw`^(activate|deactivate)\s+(${ID})\s*$`, "d");
const DESTROY_RE = new RegExp(String.raw`^destroy\s+(${ID})\s*$`, "d");
const AUTONUMBER_RE = /^autonumber(?:\s+(\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?)?\s*$/;
const TITLE_RE = /^title\s*:?\s*(.*)$/;
const HALF_ARROW_RE = /(-{1,2}\|[\\/]|[\\/]\|-{1,2}|\|-{1,2}|-{1,2}\/\/|\/\/-{1,2}|-{1,2}\\{1,2}|\\{1,2}-{1,2})/;
const IGNORED_RE = /^(links?|properties|details)\b/;
const SILENT_RE = /^(accTitle|accDescr)\b/;

/** The `"type"` value from a participant's `@{ ... }` configuration. */
function getConfiguredType(config: string | undefined): string | null {
  if (!config) return null;
  return /"type"\s*:\s*"([^"]*)"/.exec(config)?.[1] ?? null;
}

/** The `"alias"` value from a participant's `@{ ... }` configuration. */
function getConfiguredAlias(config: string | undefined): string | null {
  if (!config) return null;
  return /"alias"\s*:\s*"([^"]*)"/.exec(config)?.[1] ?? null;
}

/** Parse Mermaid sequence-diagram text into a model with source spans. */
export function parseSequenceDiagram(source: string): SequenceDiagram {
  const diagnostics: Diagnostic[] = [];
  const participants = new Map<string, Participant>();
  const messages: Message[] = [];
  const notes: SequenceNote[] = [];
  const blocks: Block[] = [];
  const events: SequenceEvent[] = [];
  let autonumber: SequenceDiagram["autonumber"] = null;
  let title: string | null = null;
  let headerEnd = -1;
  /** Open blocks; `box` groups are tracked so their `end` matches, but are not drawn. */
  const stack: ({ type: "block"; block: Block } | { type: "box"; span: Span })[] = [];

  const report = (span: Span, message: string, severity: Diagnostic["severity"] = "error"): void => {
    diagnostics.push({ from: span.from, to: Math.max(span.to, span.from + 1), severity, message });
  };

  const getParent = (): string | null => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const entry = stack[i];
      if (entry.type === "block") return entry.block.id;
    }
    return null;
  };

  const addRef = (id: string, span: Span): Participant => {
    let p = participants.get(id);
    if (!p) {
      p = { id, label: null, kind: "participant", type: null, refs: [], declSpan: null, keywordSpan: null, labelSpan: null, created: false };
      participants.set(id, p);
    }
    p.refs.push(span);
    return p;
  };

  const lines = splitLines(source);
  let sawContent = false;
  for (let index = skipFrontMatter(lines); index < lines.length; index++) {
    const line: Line = lines[index];
    const { text } = line;
    const lineSpan = { from: line.from, to: line.to };
    if (text === "" || text.startsWith("%%") || text.startsWith("```")) continue;

    if (headerEnd < 0 && !sawContent && /^sequenceDiagram$/.test(text)) {
      headerEnd = line.to;
      continue;
    }
    if (!sawContent && headerEnd < 0) report(lineSpan, "The first line should be `sequenceDiagram`.", "warning");
    sawContent = true;

    let match: RegExpExecArray | null;

    if ((match = DECLARATION_RE.exec(text))) {
      const indices = match.indices!;
      const id = match[3];
      const p = addRef(id, createSpan(line.from, indices[3]));
      if (!p.declSpan) {
        p.declSpan = lineSpan;
        p.kind = match[2] as ParticipantKind;
        p.keywordSpan = createSpan(line.from, indices[2]);
        p.type = getConfiguredType(match[5]);
        const alias = match[6] ?? getConfiguredAlias(match[5]);
        if (alias !== null && alias !== undefined) {
          p.label = decodeMermaidText(alias);
          p.labelSpan = match[6] !== undefined ? createSpan(line.from, indices[6]) : null;
        }
        p.created = !!match[1];
      }
      if (match[1]) report(lineSpan, "Created participants are drawn from the top, like the others.", "warning");
      continue;
    }

    if ((match = NOTE_RE.exec(text))) {
      const indices = match.indices!;
      const placement = match[1].toLowerCase().replace(/\s+/g, " ") as SequenceNote["placement"];
      const targets = [match[2]];
      addRef(match[2], createSpan(line.from, indices[2]));
      if (match[3] !== undefined) {
        targets.push(match[3]);
        addRef(match[3], createSpan(line.from, indices[3]));
        if (placement !== "over") report(lineSpan, "A note for two participants must be `over` them; it is drawn over both.", "warning");
      }
      const note: SequenceNote = { id: `n${notes.length}`, placement, targets, text: decodeMermaidText(match[4].trim()), span: lineSpan, parent: getParent() };
      notes.push(note);
      events.push({ type: "note", id: note.id });
      continue;
    }

    if ((match = BLOCK_RE.exec(text))) {
      const indices = match.indices!;
      const block: Block = {
        id: `b${blocks.length}`,
        kind: match[1] as BlockKind,
        label: decodeMermaidText(match[2] ?? ""),
        keywordSpan: createSpan(line.from, indices[1]),
        labelSpan: match[2] !== undefined ? createSpan(line.from, indices[2]) : null,
        startSpan: lineSpan,
        endSpan: null,
        branches: [],
        parent: getParent(),
      };
      blocks.push(block);
      stack.push({ type: "block", block });
      events.push({ type: "block-start", id: block.id });
      continue;
    }

    if ((match = BRANCH_RE.exec(text))) {
      const top = stack[stack.length - 1];
      const keyword = match[1];
      if (!top || top.type !== "block" || BRANCH_KEYWORDS[top.block.kind] !== keyword) {
        report(lineSpan, `\`${keyword}\` belongs inside ${keyword === "else" ? "an `alt`" : keyword === "and" ? "a `par`" : "a `critical`"} block.`);
        continue;
      }
      const indices = match.indices!;
      top.block.branches.push({
        label: decodeMermaidText(match[2] ?? ""),
        span: lineSpan,
        labelSpan: match[2] !== undefined ? createSpan(line.from, indices[2]) : null,
      });
      events.push({ type: "branch", id: top.block.id, index: top.block.branches.length - 1 });
      continue;
    }

    if (text === "end") {
      const top = stack.pop();
      if (!top) report(lineSpan, "This `end` closes nothing.");
      else if (top.type === "block") {
        top.block.endSpan = lineSpan;
        events.push({ type: "block-end", id: top.block.id });
      }
      continue;
    }

    if (/^box\b/.test(text)) {
      stack.push({ type: "box", span: lineSpan });
      report(lineSpan, "Participant groups (`box`) are kept in the text but not drawn.", "warning");
      continue;
    }

    if ((match = ACTIVATION_RE.exec(text))) {
      const id = match[2];
      addRef(id, createSpan(line.from, match.indices![2]));
      events.push({ type: match[1] as "activate" | "deactivate", participant: id, span: lineSpan, parent: getParent() });
      continue;
    }

    if ((match = AUTONUMBER_RE.exec(text))) {
      autonumber = { span: lineSpan, start: match[1] ? Number(match[1]) : 1, step: match[2] ? Number(match[2]) : 1 };
      continue;
    }

    // Central connections (`A->>()B`) are drawn as plain messages.
    let messageText = text;
    if (/(\(\))\s*(-|<<)|(>|-|x|\))\s*\(\)/.test(text)) {
      messageText = text.replace(/\(\)(?=\s*(-|<<))/g, "  ").replace(/(?<=(>|-|x|\)))\(\)/g, "  ");
      if (messageText !== text) report(lineSpan, "Central connections are drawn as plain messages.", "warning");
    }
    if ((match = MESSAGE_RE.exec(messageText))) {
      const indices = match.indices!;
      const from = match[1];
      const to = match[4];
      const fromSpan = createSpan(line.from, indices[1]);
      const toSpan = createSpan(line.from, indices[4]);
      addRef(from, fromSpan);
      addRef(to, toSpan);
      const arrow = ARROWS.find((a) => a.token === match![2])!;
      let textSpan: Span | null = null;
      let label = "";
      if (match[5] !== undefined) {
        const raw = match[5];
        const lead = raw.length - raw.trimStart().length;
        const start = indices[5]![0] + lead;
        label = raw.trim();
        textSpan = { from: line.from + start, to: line.from + start + label.length };
      }
      const message: Message = {
        id: `m${messages.length}`,
        from,
        to,
        fromSpan,
        toSpan,
        arrow,
        activate: match[3] === "+",
        deactivate: match[3] === "-",
        text: decodeMermaidText(label),
        textSpan,
        span: lineSpan,
        parent: getParent(),
      };
      messages.push(message);
      events.push({ type: "message", id: message.id });
      continue;
    }

    if ((match = DESTROY_RE.exec(text))) {
      addRef(match[1], createSpan(line.from, match.indices![1]));
      report(lineSpan, "Destroying a participant is kept in the text but not drawn.", "warning");
      continue;
    }
    if ((match = TITLE_RE.exec(text))) {
      title = decodeMermaidText(match[1].trim()) || null;
      continue;
    }
    if (IGNORED_RE.test(text)) {
      report(lineSpan, "Links and properties are kept in the text but not drawn.", "warning");
      continue;
    }
    if (SILENT_RE.test(text)) continue;
    if (HALF_ARROW_RE.test(text)) {
      report(lineSpan, "Half arrows are kept in the text but not drawn by this editor.", "warning");
      continue;
    }
    if (/^note\b/i.test(text)) {
      report(lineSpan, "Expected a note such as `Note right of Alice: Text` or `Note over Alice,Bob: Text`.");
    } else if (/(-|<<)/.test(text)) {
      report(lineSpan, "Expected a message such as `Alice->>Bob: Hello` (arrows: ->> -->> -> --> -x --x -) --)).");
    } else {
      report(lineSpan, "Cannot read this line. Expected a participant, a message (`Alice->>Bob: Hello`), a note or a block such as `loop`.");
    }
  }

  for (const entry of stack) {
    if (entry.type === "block") report(entry.block.startSpan, `This \`${entry.block.kind}\` block is never closed with \`end\`.`);
    else report(entry.span, "This `box` is never closed with `end`.");
  }

  return {
    kind: "sequence",
    participants: [...participants.values()],
    messages,
    notes,
    blocks,
    events,
    autonumber,
    title,
    diagnostics,
    headerEnd,
  };
}
