/**
 * Parser for the class-diagram subset of Mermaid (`classDiagram`).
 *
 * The parser is line oriented, like Mermaid's. A line it cannot read becomes an
 * error diagnostic and is skipped, so the rest of the diagram still renders
 * while the user types. Every name, member and statement keeps its source span.
 */
import type {
  ClassBody,
  ClassDef,
  Diagnostic,
  Diagram,
  Direction,
  EndKind,
  Member,
  Note,
  Relation,
  Span,
  Visibility,
} from "./model";

const NAME = String.raw`(?:\x60[^\x60]+\x60|[\p{L}\p{N}_][\p{L}\p{N}_\-]*)`;
const LEFT_END = String.raw`(<\||\*|o|<|\(\))?`;
const LINE = String.raw`(--|\.\.)`;
const RIGHT_END = String.raw`(\|>|\*|o(?=[\s"]|$)|>|\(\))?`;

const RELATION_RE = new RegExp(
  String.raw`^(${NAME})(?:~[^~]*~)?\s*(?:"([^"]*)"\s*)?${LEFT_END}${LINE}${RIGHT_END}\s*(?:"([^"]*)"\s*)?(${NAME})(?:~[^~]*~)?\s*(?::\s*(.*?))?\s*$`,
  "du",
);
const CLASS_RE = new RegExp(
  String.raw`^class\s+(${NAME})(?:~([^~]*)~)?(?:\["([^"]*)"\])?(?::::[\w-]+)?\s*(\{)?\s*(\})?\s*$`,
  "du",
);
const ANNOTATION_RE = new RegExp(String.raw`^<<\s*([^>]*?)\s*>>\s*(${NAME})\s*$`, "du");
const MEMBER_STATEMENT_RE = new RegExp(String.raw`^(${NAME})\s*:\s*(.*?)\s*$`, "du");
const NOTE_RE = new RegExp(String.raw`^note\s+(?:for\s+(${NAME})\s+)?"((?:[^"\\]|\\.)*)"\s*$`, "du");
const NAMESPACE_RE = new RegExp(String.raw`^namespace\s+(${NAME}(?:\.${NAME})*)\s*\{\s*$`, "du");
const DIRECTION_RE = /^direction\s+(TB|TD|BT|LR|RL)\s*$/;
const IGNORED_RE = /^(style|classDef|cssClass|click|link|callback)\b/;
const SILENT_RE = /^(accTitle|accDescr|title)\b/;

interface Line {
  /** Offset of the first non-blank character. */
  from: number;
  /** Offset after the last non-blank character. */
  to: number;
  /** Trimmed text. */
  text: string;
  /** Leading whitespace. */
  indent: string;
}

function splitLines(source: string): Line[] {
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

/** Strip backticks from a quoted class name. */
function getPlainName(token: string): string {
  return token.startsWith("`") && token.endsWith("`") ? token.slice(1, -1) : token;
}

function createSpan(base: number, indices: [number, number] | undefined): Span {
  if (!indices) return { from: base, to: base };
  return { from: base + indices[0], to: base + indices[1] };
}

function parseEnd(token: string | undefined): EndKind {
  switch (token) {
    case "<|":
    case "|>":
      return "triangle";
    case "*":
      return "diamond-filled";
    case "o":
      return "diamond-hollow";
    case "<":
    case ">":
      return "arrow";
    case "()":
      return "lollipop";
    default:
      return "none";
  }
}

/** Parse one member line (`+String name`, `+getName() String$`, ...). */
export function parseMember(text: string, span: Span, statementSpan: Span, inBody: boolean): Member {
  let body = text.trim();
  let isStatic = false;
  let isAbstract = false;
  const take = (classifier: string): void => {
    if (classifier === "$") isStatic = true;
    else isAbstract = true;
  };
  if (/[$*]$/.test(body)) {
    take(body.slice(-1));
    body = body.slice(0, -1).trimEnd();
  }
  const close = body.lastIndexOf(")");
  if (close >= 0 && /[$*]/.test(body[close + 1] ?? "")) {
    take(body[close + 1]);
    body = body.slice(0, close + 1) + body.slice(close + 2);
  }
  const visibility = (/^[+\-#~]/.test(body) ? body[0] : "") as Visibility;
  return {
    text: body,
    kind: body.includes("(") ? "method" : "attribute",
    visibility,
    isStatic,
    isAbstract,
    span,
    statementSpan,
    inBody,
  };
}

/** Parse Mermaid class-diagram text into a diagram model with source spans. */
export function parseDiagram(source: string): Diagram {
  const diagnostics: Diagnostic[] = [];
  const classes = new Map<string, ClassDef>();
  const relations: Relation[] = [];
  const notes: Note[] = [];
  let direction: Direction = "TB";
  let headerEnd = -1;
  const namespaceStack: string[] = [];

  const getClass = (name: string): ClassDef => {
    let cls = classes.get(name);
    if (!cls) {
      cls = {
        name,
        label: null,
        generic: null,
        stereotype: null,
        members: [],
        refs: [],
        declSpan: null,
        body: null,
        stereotypeSpan: null,
        bodyStereotypeStatement: null,
        annotationStatements: [],
        namespace: namespaceStack.length ? namespaceStack.join(".") : null,
      };
      classes.set(name, cls);
    }
    return cls;
  };

  const addRef = (name: string, span: Span): ClassDef => {
    const cls = getClass(name);
    cls.refs.push({ span });
    return cls;
  };

  const report = (line: Line | Span, message: string, severity: Diagnostic["severity"] = "error"): void => {
    diagnostics.push({ from: line.from, to: Math.max(line.to, line.from + 1), severity, message });
  };

  const lines = splitLines(source);
  let index = 0;

  // Optional YAML front matter (`---` ... `---`) before anything else.
  while (index < lines.length && lines[index].text === "") index++;
  if (lines[index]?.text === "---") {
    let end = index + 1;
    while (end < lines.length && lines[end].text !== "---") end++;
    if (end < lines.length) index = end + 1;
  }

  let sawContent = false;
  for (; index < lines.length; index++) {
    const line = lines[index];
    const { text } = line;
    if (text === "" || text.startsWith("%%") || text.startsWith("```")) continue;

    if (headerEnd < 0 && !sawContent && /^classDiagram(-v2)?$/.test(text)) {
      headerEnd = line.to;
      continue;
    }
    if (!sawContent && headerEnd < 0) {
      report({ from: line.from, to: line.to }, "The first line should be `classDiagram`, so other Mermaid tools can read this text.", "warning");
    }
    sawContent = true;

    let match: RegExpExecArray | null;

    if ((match = DIRECTION_RE.exec(text))) {
      direction = (match[1] === "TD" ? "TB" : match[1]) as Direction;
      continue;
    }

    if ((match = NAMESPACE_RE.exec(text))) {
      namespaceStack.push(match[1]);
      continue;
    }

    if (text === "}") {
      if (namespaceStack.length) namespaceStack.pop();
      else report(line, "This `}` closes nothing.");
      continue;
    }

    if ((match = CLASS_RE.exec(text))) {
      const indices = match.indices!;
      const name = getPlainName(match[1]);
      const nameSpan = createSpan(line.from, indices[1]);
      const cls = addRef(name, nameSpan);
      if (match[2] !== undefined) cls.generic = match[2];
      if (match[3] !== undefined) cls.label = match[3];
      const opens = match[4] !== undefined;
      const closesSameLine = match[5] !== undefined;
      let declEnd = line.to;
      if (opens) {
        const braceFrom = line.from + indices[4]![0];
        if (closesSameLine) {
          const braceTo = line.from + indices[5]![0];
          if (!cls.body) cls.body = { span: { from: braceFrom, to: braceTo + 1 }, innerFrom: braceFrom + 1, innerTo: braceTo, indent: line.indent + "  " };
        } else {
          // Read the body up to the closing brace.
          let closed = false;
          let detectedIndent: string | null = null;
          const bodyMembers: Member[] = [];
          let bodyStereotype: { name: string; span: Span; statement: Span } | null = null;
          let j = index + 1;
          for (; j < lines.length; j++) {
            const inner = lines[j];
            if (inner.text === "}") {
              closed = true;
              break;
            }
            if (inner.text === "" || inner.text.startsWith("%%")) continue;
            if (detectedIndent === null) detectedIndent = inner.indent;
            const stereo = /^<<\s*([^>]*?)\s*>>$/d.exec(inner.text);
            if (stereo) {
              bodyStereotype = { name: stereo[1], span: createSpan(inner.from, stereo.indices![1]), statement: { from: inner.from, to: inner.to } };
              continue;
            }
            const memberText = inner.text.endsWith("}") ? null : inner.text;
            if (memberText === null) {
              report(inner, "Put the closing `}` on its own line.");
              continue;
            }
            const span = { from: inner.from, to: inner.to };
            bodyMembers.push(parseMember(memberText, span, span, true));
          }
          if (!closed) {
            report({ from: braceFrom, to: braceFrom + 1 }, `The body of class ${name} is never closed with \`}\`.`);
            j = lines.length - 1;
          }
          const closing = lines[j];
          if (!cls.body && closed) {
            cls.body = {
              span: { from: braceFrom, to: closing.to },
              innerFrom: braceFrom + 1,
              innerTo: closing.from,
              indent: detectedIndent ?? line.indent + "  ",
            } satisfies ClassBody;
          }
          cls.members.push(...bodyMembers);
          if (bodyStereotype) {
            cls.stereotype = bodyStereotype.name;
            cls.stereotypeSpan = bodyStereotype.span;
            cls.bodyStereotypeStatement = bodyStereotype.statement;
          }
          declEnd = closed ? closing.to : line.to;
          index = j;
        }
      }
      if (!cls.declSpan) cls.declSpan = { from: line.from, to: declEnd };
      continue;
    }

    if ((match = ANNOTATION_RE.exec(text))) {
      const indices = match.indices!;
      const cls = addRef(getPlainName(match[2]), createSpan(line.from, indices[2]));
      cls.stereotype = match[1];
      cls.stereotypeSpan = createSpan(line.from, indices[1]);
      cls.annotationStatements.push({ from: line.from, to: line.to });
      continue;
    }

    if ((match = NOTE_RE.exec(text))) {
      const forName = match[1] !== undefined ? getPlainName(match[1]) : null;
      if (forName !== null) addRef(forName, createSpan(line.from, match.indices![1]));
      const noteText = match[2].replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/<br\s*\/?>/gi, "\n");
      // The id survives edits of the note text: it is the note's place among the notes for the same class.
      const count = notes.filter((n) => n.forClass === forName).length;
      notes.push({ id: `note:${forName ?? ""}:${count}`, text: noteText, forClass: forName, span: { from: line.from, to: line.to } });
      continue;
    }

    if ((match = RELATION_RE.exec(text))) {
      const indices = match.indices!;
      const from = getPlainName(match[1]);
      const to = getPlainName(match[7]);
      const fromSpan = createSpan(line.from, indices[1]);
      const toSpan = createSpan(line.from, indices[7]);
      addRef(from, fromSpan);
      addRef(to, toSpan);
      const base = `${from}|${to}|`;
      const occurrence = relations.filter((r) => r.id.startsWith(base)).length;
      relations.push({
        id: base + occurrence,
        from,
        to,
        fromEnd: parseEnd(match[3]),
        toEnd: parseEnd(match[5]),
        dashed: match[4] === "..",
        fromSpan,
        toSpan,
        fromCardinality: match[2] ?? null,
        toCardinality: match[6] ?? null,
        label: match[8] ? match[8] : null,
        span: { from: line.from, to: line.to },
      });
      continue;
    }

    if ((match = MEMBER_STATEMENT_RE.exec(text))) {
      const indices = match.indices!;
      const cls = addRef(getPlainName(match[1]), createSpan(line.from, indices[1]));
      if (match[2] === "") {
        report(line, "Write the member after the colon, for example `Account : +balance int`.");
        continue;
      }
      cls.members.push(parseMember(match[2], createSpan(line.from, indices[2]), { from: line.from, to: line.to }, false));
      continue;
    }

    if (IGNORED_RE.test(text)) {
      report(line, "Styling and links are kept in the text but not drawn by this editor.", "warning");
      continue;
    }
    if (SILENT_RE.test(text)) continue;

    if (/^class\b/.test(text)) {
      report(line, "Expected a class name, for example `class Customer` or `class Customer {`.");
    } else if (/(--|\.\.)/.test(text)) {
      report(line, "Expected a relation such as `Customer --> Order` (names may contain letters, digits, _ and -).");
    } else {
      report(line, "Cannot read this line. Expected a class, relation (`A --> B`), member (`A : +name`) or note.");
    }
  }

  if (namespaceStack.length) {
    const last = lines[lines.length - 1];
    report({ from: last.to, to: last.to + 1 }, `The namespace ${namespaceStack[namespaceStack.length - 1]} is never closed with \`}\`.`);
  }

  return { classes: [...classes.values()], relations, notes, direction, diagnostics, headerEnd };
}
