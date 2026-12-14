/** Syntax highlighting for Mermaid class diagrams (a small stream tokenizer). */
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";

const KEYWORDS = new Set(["classDiagram", "classDiagram-v2", "class", "direction", "namespace", "note", "for", "style", "classDef", "cssClass", "click", "link", "callback"]);

interface State {
  inBody: boolean;
}

export const mermaidClassLanguage = StreamLanguage.define<State>({
  name: "mermaid-class",
  startState: () => ({ inBody: false }),
  token(stream, state) {
    if (stream.eatSpace()) return null;
    if (stream.sol() && stream.match(/^%%.*/)) return "comment";
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    if (stream.match(/^<<[^>]*>>/)) return "meta";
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
      if (KEYWORDS.has(word) && !state.inBody) return "keyword";
      if (/^(TB|TD|BT|LR|RL)$/.test(word)) return "atom";
      if (stream.peek() === "(") return "variableName.function";
      return state.inBody ? "variableName" : "className";
    }
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "%%" } },
});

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
