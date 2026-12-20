/**
 * Syntax highlighting for Mermaid class, sequence and state diagrams and
 * Gantt charts (a small stream tokenizer). The header line picks the keyword
 * set.
 */
import { HighlightStyle, StreamLanguage, syntaxHighlighting, type StringStream } from "@codemirror/language";
import { tags } from "@lezer/highlight";

type Kind = "class" | "sequence" | "state" | "gantt";

const KEYWORDS: Record<Kind, Set<string>> = {
  class: new Set(["class", "direction", "namespace", "note", "for", "style", "classDef", "cssClass", "click", "link", "callback"]),
  sequence: new Set([
    "participant", "actor", "as", "loop", "alt", "else", "opt", "par", "and", "critical", "option", "break", "rect", "end",
    "note", "Note", "left", "right", "of", "over", "activate", "deactivate", "autonumber", "box", "title", "create", "destroy", "link", "links", "properties",
  ]),
  state: new Set(["state", "as", "note", "left", "right", "of", "end", "direction", "classDef", "class", "style"]),
  gantt: new Set(["active", "done", "crit", "milestone", "vert", "after", "until"]),
};

/** Gantt statements whose value runs to the end of the line. */
const GANTT_SETTING_RE = /^(dateFormat|axisFormat|tickInterval|excludes|includes|todayMarker|weekday|weekend|inclusiveEndDates|topAxis|displayMode|click|accTitle|accDescr)(?![\w-])/;

interface State {
  kind: Kind;
  inBody: boolean;
  /** After the `:` of a message, transition or description: the rest of the line is text. */
  inText: boolean;
  /** Gantt: after a setting keyword (the rest is its value), or after a task's colon (its data). */
  inSetting: boolean;
  inData: boolean;
}

export const mermaidLanguage = StreamLanguage.define<State>({
  name: "mermaid",
  startState: () => ({ kind: "class", inBody: false, inText: false, inSetting: false, inData: false }),
  copyState: (state) => ({ ...state }),
  token(stream, state) {
    if (stream.sol()) {
      state.inText = false;
      state.inSetting = false;
      state.inData = false;
    }
    if (stream.eatSpace()) return null;
    if (stream.match(/^%%.*/)) return "comment";
    if (state.inText) {
      stream.skipToEnd();
      state.inText = false;
      return "string";
    }
    const header = stream.match(/^(classDiagram(-v2)?|sequenceDiagram|stateDiagram(-v2)?|gantt)(?![\w-])/) as RegExpMatchArray | null;
    if (header) {
      state.kind = header[1].startsWith("sequence") ? "sequence" : header[1].startsWith("state") ? "state" : header[1] === "gantt" ? "gantt" : "class";
      state.inBody = false;
      return "keyword";
    }
    if (state.kind === "gantt") return tokenizeGantt(stream, state);
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    if (stream.match(/^<<[^>]*>>/)) return "meta";
    if (state.kind === "class") return tokenizeClass(stream, state);
    if (stream.match(/^\[\*\]/)) return "atom";
    if (state.kind === "sequence" && stream.match(/^(?:<<)?--?(?:>>|>|x|\))[+-]?/)) return "operator";
    if (state.kind === "state" && stream.match(/^-->|^--(?=\s|$)/)) return "operator";
    if (stream.match(/^[{}]/)) return "brace";
    if (stream.match(/^,/)) return "punctuation";
    if (stream.match(/^:{1,3}/)) {
      if (stream.current() === ":") state.inText = true;
      return "punctuation";
    }
    if (stream.match(/^[\p{L}\p{N}_][\p{L}\p{N}_.]*/u)) {
      const word = stream.current();
      if (KEYWORDS[state.kind].has(word) || (state.kind === "sequence" && KEYWORDS.sequence.has(word.toLowerCase()))) {
        // A title or a frame condition runs to the end of the line.
        if (/^(title|loop|alt|else|opt|par|and|critical|option|break|rect|box)$/.test(word)) state.inText = true;
        return "keyword";
      }
      if (/^(TB|TD|BT|LR|RL)$/.test(word)) return "atom";
      return "className";
    }
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "%%" } },
});

function tokenizeGantt(stream: StringStream, state: State): string | null {
  if (state.inSetting) {
    stream.skipToEnd();
    return "atom";
  }
  if (state.inData) {
    if (stream.match(/^,/)) return "punctuation";
    if (stream.match(/^[^,\s]+/)) {
      const word = stream.current();
      if (KEYWORDS.gantt.has(word)) return "keyword";
      // Dates, times and durations.
      return /^[\d][\d:./-]*(ms|[smhdwMy])?$/.test(word) ? "atom" : "variableName";
    }
    stream.next();
    return null;
  }
  const atLineStart = stream.column() === stream.indentation();
  if (atLineStart && stream.match(/^(title|section)(?![\w-])/)) {
    state.inText = true;
    return "keyword";
  }
  if (atLineStart && stream.match(GANTT_SETTING_RE)) {
    state.inSetting = true;
    return "keyword";
  }
  if (stream.eat(":")) {
    state.inData = true;
    return "punctuation";
  }
  // A task's name runs up to its colon.
  if (stream.match(/^[^:]+/)) return "className";
  stream.next();
  return null;
}

function tokenizeClass(stream: StringStream, state: State): string | null {
  if (stream.match(/^(<\||\*|o|<|\(\))?(--|\.\.)(\|>|\*|o(?=[\s"]|$)|>|\(\))?/)) return "operator";
  if (stream.match(/^[{}]/)) {
    state.inBody = stream.current() === "{";
    return "brace";
  }
  if (stream.match(/^:{1,3}/)) return "punctuation";
  if (stream.match(/^[+\-#~](?=\S)/)) return "modifier";
  if (stream.match(/^[$*](?=\s|$)/)) return "modifier";
  if (stream.match(/^`[^`]*`?/)) return "className";
  if (stream.match(/^~[^~\s]*~/)) return "typeName";
  if (stream.match(/^[\p{L}\p{N}_][\p{L}\p{N}_-]*/u)) {
    const word = stream.current();
    if (KEYWORDS.class.has(word) && !state.inBody) return "keyword";
    if (/^(TB|TD|BT|LR|RL)$/.test(word)) return "atom";
    if (stream.peek() === "(") return "variableName.function";
    return state.inBody ? "variableName" : "className";
  }
  stream.next();
  return null;
}

export const mermaidHighlightStyle = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.comment, color: "var(--syntax-comment)", fontStyle: "italic" },
    { tag: tags.keyword, color: "var(--syntax-keyword)", fontWeight: "600" },
    { tag: tags.string, color: "var(--syntax-string)" },
    { tag: tags.meta, color: "var(--syntax-meta)" },
    { tag: tags.operator, color: "var(--syntax-operator)", fontWeight: "600" },
    { tag: tags.className, color: "var(--syntax-class)" },
    { tag: tags.typeName, color: "var(--syntax-meta)" },
    { tag: tags.function(tags.variableName), color: "var(--syntax-function)" },
    { tag: tags.modifier, color: "var(--syntax-operator)" },
    { tag: tags.atom, color: "var(--syntax-meta)" },
    { tag: tags.brace, color: "var(--muted)" },
    { tag: tags.punctuation, color: "var(--muted)" },
  ]),
);
