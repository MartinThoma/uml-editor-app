/**
 * Parser for Mermaid state diagrams (`stateDiagram` / `stateDiagram-v2`).
 *
 * Line oriented like the other parsers. Composite states (`state X { … }`)
 * nest; `[*]` is a separate start or end point per composite (and per
 * concurrent region).
 */
import { createSpan, decodeMermaidText, skipFrontMatter, splitLines } from "../common/source";
import type { Diagnostic, Direction, Span } from "../uml/model";
import type { StateDiagram, StateKind, StateNode, StateNote, Transition } from "./model";

const ID = String.raw`[\p{L}\p{N}_](?:[\p{L}\p{N}_.\-]*[\p{L}\p{N}_.])?`;
const END_POINT = String.raw`\[\*\]`;
const CLASS_SUFFIX = String.raw`(?::::[\w-]+)?`;

const STATE_RE = new RegExp(
  String.raw`^state\s+(?:"([^"]*)"\s+as\s+(${ID})|(${ID}))${CLASS_SUFFIX}(?:\s*(<<\s*(choice|fork|join)\s*>>))?\s*(\{)?\s*(\})?\s*$`,
  "du",
);
const TRANSITION_RE = new RegExp(
  String.raw`^(${ID}|${END_POINT})(${CLASS_SUFFIX})\s*-->\s*(${ID}|${END_POINT})(${CLASS_SUFFIX})\s*(?::\s*(.*?))?\s*$`,
  "du",
);
const DESCRIPTION_RE = new RegExp(String.raw`^(${ID})\s*:\s*(.*?)\s*$`, "du");
const BARE_RE = new RegExp(String.raw`^(${ID})(${CLASS_SUFFIX})$`, "du");
const NOTE_LINE_RE = new RegExp(String.raw`^note\s+(left|right)\s+of\s+(${ID})\s*:\s*(.*?)\s*$`, "du");
const NOTE_BLOCK_RE = new RegExp(String.raw`^note\s+(left|right)\s+of\s+(${ID})\s*$`, "du");
const DIRECTION_RE = /^direction\s+(TB|TD|BT|LR|RL)\s*$/;
const IGNORED_RE = /^(classDef|class|style)\b/;
const SILENT_RE = /^(accTitle|accDescr|title)\b/;

/** Remove a trailing `%%` comment that is not inside quotes. */
function stripComment(text: string): string {
  let quoted = false;
  for (let i = 0; i < text.length - 1; i++) {
    if (text[i] === '"') quoted = !quoted;
    if (!quoted && text[i] === "%" && text[i + 1] === "%") return text.slice(0, i).trimEnd();
  }
  return text;
}

/** Parse Mermaid state-diagram text into a model with source spans. */
export function parseStateDiagram(source: string): StateDiagram {
  const diagnostics: Diagnostic[] = [];
  const states = new Map<string, StateNode>();
  const transitions: Transition[] = [];
  const notes: StateNote[] = [];
  let direction: Direction = "TB";
  let headerEnd = -1;
  const stack: { node: StateNode; region: number; open: Span }[] = [];

  const report = (span: Span, message: string, severity: Diagnostic["severity"] = "error"): void => {
    diagnostics.push({ from: span.from, to: Math.max(span.to, span.from + 1), severity, message });
  };

  const getParent = (): string | null => stack[stack.length - 1]?.node.key ?? null;

  const createNode = (key: string, name: string, kind: StateKind): StateNode => ({
    key,
    name,
    kind,
    label: null,
    labelSpan: null,
    descriptions: [],
    refs: [],
    declSpans: [],
    kindSpan: null,
    parent: getParent(),
    composite: null,
  });

  /** The state named `name`, or the start/end point of the current scope for `[*]`. */
  const getNode = (name: string, role: "start" | "end", span: Span): StateNode => {
    let key = name;
    if (name === "[*]") {
      const top = stack[stack.length - 1];
      const prefix = top ? `${top.node.key}/${top.region ? `${top.region}/` : ""}` : "";
      key = `${prefix}[*]${role}`;
    }
    let node = states.get(key);
    if (!node) {
      node = createNode(key, name, name === "[*]" ? role : "state");
      states.set(key, node);
    }
    node.refs.push(span);
    return node;
  };

  const lines = splitLines(source);
  let sawContent = false;
  for (let index = skipFrontMatter(lines); index < lines.length; index++) {
    const line = lines[index];
    if (line.text === "" || line.text.startsWith("%%") || line.text.startsWith("```")) continue;
    const text = stripComment(line.text);
    const lineSpan = { from: line.from, to: line.from + text.length };

    if (headerEnd < 0 && !sawContent && /^stateDiagram(-v2)?$/.test(text)) {
      headerEnd = line.to;
      continue;
    }
    if (!sawContent && headerEnd < 0) report(lineSpan, "The first line should be `stateDiagram-v2`.", "warning");
    sawContent = true;

    let match: RegExpExecArray | null;

    if ((match = DIRECTION_RE.exec(text))) {
      if (!stack.length) direction = (match[1] === "TD" ? "TB" : match[1]) as Direction;
      continue;
    }

    if (text === "}") {
      const top = stack.pop();
      if (!top) {
        report(lineSpan, "This `}` closes nothing.");
        continue;
      }
      top.node.composite = {
        span: { from: top.open.from, to: line.to },
        innerFrom: top.node.composite!.innerFrom,
        innerTo: line.from,
        indent: top.node.composite!.indent,
        regions: top.region + 1,
      };
      continue;
    }

    if (text === "--") {
      const top = stack[stack.length - 1];
      if (!top) report(lineSpan, "`--` separates concurrent regions inside a composite state.");
      else {
        top.region++;
        report(lineSpan, "Concurrent regions are drawn in one frame, without a divider.", "warning");
      }
      continue;
    }

    if ((match = STATE_RE.exec(text))) {
      const indices = match.indices!;
      const nameIndex = match[2] !== undefined ? 2 : 3;
      const node = getNode(match[nameIndex], "start", createSpan(line.from, indices[nameIndex]));
      if (match[1] !== undefined) {
        node.label = decodeMermaidText(match[1]);
        node.labelSpan = createSpan(line.from, indices[1]);
      }
      if (match[5] !== undefined) {
        node.kind = match[5] as StateKind;
        node.kindSpan = createSpan(line.from, indices[4]);
      }
      if (/:::/.test(text)) report(lineSpan, "Styles are kept in the text but not drawn.", "warning");
      if (match[6] !== undefined && match[7] === undefined) {
        const brace = line.from + indices[6]![0];
        node.composite = { span: lineSpan, innerFrom: brace + 1, innerTo: brace + 1, indent: line.indent + "  ", regions: 1 };
        // Detect the indentation of the body from its first statement.
        for (let j = index + 1; j < lines.length; j++) {
          if (lines[j].text && lines[j].text !== "}") {
            node.composite.indent = lines[j].indent;
            break;
          }
          if (lines[j].text === "}") break;
        }
        stack.push({ node, region: 0, open: lineSpan });
      } else if (match[6] !== undefined) {
        const brace = line.from + indices[6]![0];
        node.composite = { span: lineSpan, innerFrom: brace + 1, innerTo: line.from + indices[7]![0], indent: line.indent + "  ", regions: 1 };
      } else node.declSpans.push(lineSpan);
      continue;
    }

    if ((match = NOTE_LINE_RE.exec(text))) {
      const indices = match.indices!;
      const target = getNode(match[2], "start", createSpan(line.from, indices[2]));
      const count = notes.filter((n) => n.target === target.key).length;
      notes.push({ id: `note:${target.key}:${count}`, target: target.key, side: match[1] as "left" | "right", text: decodeMermaidText(match[3]), span: lineSpan });
      continue;
    }

    if ((match = NOTE_BLOCK_RE.exec(text))) {
      const indices = match.indices!;
      const target = getNode(match[2], "start", createSpan(line.from, indices[2]));
      const body: string[] = [];
      let j = index + 1;
      for (; j < lines.length && lines[j].text !== "end note"; j++) body.push(lines[j].text);
      if (j >= lines.length) {
        report(lineSpan, "This note is never closed with `end note`.");
        j = lines.length - 1;
      }
      const count = notes.filter((n) => n.target === target.key).length;
      notes.push({
        id: `note:${target.key}:${count}`,
        target: target.key,
        side: match[1] as "left" | "right",
        text: decodeMermaidText(body.join("\n").trim()),
        span: { from: line.from, to: lines[j].to },
      });
      index = j;
      continue;
    }

    if ((match = TRANSITION_RE.exec(text))) {
      const indices = match.indices!;
      const fromSpan = createSpan(line.from, indices[1]);
      const toSpan = createSpan(line.from, indices[3]);
      const from = getNode(match[1], "start", fromSpan);
      const to = getNode(match[3], "end", toSpan);
      if (match[2] || match[4]) report(lineSpan, "Styles are kept in the text but not drawn.", "warning");
      transitions.push({
        id: `t${transitions.length}`,
        from: from.key,
        to: to.key,
        fromSpan,
        toSpan,
        label: match[5] ? decodeMermaidText(match[5]) : null,
        labelSpan: match[5] ? createSpan(line.from, indices[5]) : null,
        span: lineSpan,
        parent: getParent(),
      });
      continue;
    }

    if ((match = DESCRIPTION_RE.exec(text))) {
      const indices = match.indices!;
      const node = getNode(match[1], "start", createSpan(line.from, indices[1]));
      if (match[2]) node.descriptions.push({ text: decodeMermaidText(match[2]), span: createSpan(line.from, indices[2]), statementSpan: lineSpan });
      else report(lineSpan, "Write the description after the colon, for example `Idle : waiting for input`.");
      continue;
    }

    if ((match = BARE_RE.exec(text))) {
      const node = getNode(match[1], "start", createSpan(line.from, match.indices![1]));
      node.declSpans.push(lineSpan);
      if (match[2]) report(lineSpan, "Styles are kept in the text but not drawn.", "warning");
      continue;
    }

    if (IGNORED_RE.test(text)) {
      report(lineSpan, "Styles are kept in the text but not drawn.", "warning");
      continue;
    }
    if (SILENT_RE.test(text)) continue;

    if (/^state\b/.test(text)) report(lineSpan, 'Expected a state such as `state Idle`, `state "Waiting" as Idle`, `state Check <<choice>>` or `state Busy {`.');
    else if (text.includes("-->")) report(lineSpan, "Expected a transition such as `Idle --> Busy : start` (ids may contain letters, digits, _ and .).");
    else if (/^note\b/.test(text)) report(lineSpan, "Expected a note such as `note right of Idle : Text`, or `note left of Idle` with `end note` below.");
    else report(lineSpan, "Cannot read this line. Expected a state, a transition (`A --> B`), a description (`A : text`) or a note.");
  }

  for (const entry of stack) report(entry.open, `The composite state ${entry.node.name} is never closed with \`}\`.`);

  return { kind: "state", states: [...states.values()], transitions, notes, direction, diagnostics, headerEnd };
}
