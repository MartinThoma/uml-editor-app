/**
 * Parser for Mermaid Gantt charts (`gantt`).
 *
 * Line oriented like the other parsers: a line it cannot read is an error and
 * skipped, valid Mermaid that this editor does not draw is a warning, and the
 * rest still renders. Dates are resolved after all lines are read, because
 * `after` and `until` may name tasks further down.
 */
import { createSpan, decodeMermaidText, skipFrontMatter, splitLines } from "../common/source";
import type { Diagnostic, Span } from "../uml/model";
import {
  addDuration,
  compileDateFormat,
  createDayRules,
  DAY,
  DEFAULT_AXIS_FORMAT,
  DEFAULT_DATE_FORMAT,
  extendForExcludedDays,
  findWeekday,
  getDayStart,
  parseDate,
  parseDuration,
  parseTickInterval,
  type DateFormat,
} from "./dates";
import { TASK_TAGS, type GanttDiagram, type GanttSection, type GanttTask, type TaskEnd, type TaskStart, type TaskTag } from "./model";

const KEYWORD_RE = /^(title|dateFormat|axisFormat|tickInterval|excludes|includes|weekday|weekend|todayMarker|section|click)(?:\s+(.*?))?\s*$/d;
/** `accTitle: …`, `accDescr: …` and the multi-line `accDescr { … }`: accessibility texts, kept and not drawn. */
const ACCESSIBILITY_RE = /^acc(Title|Descr)\s*:/;
const ACC_DESCR_BLOCK_RE = /^accDescr\s*\{/;
const TASK_RE = /^([^:]+?)\s*:(.*)$/d;
const AFTER_RE = /^after\s+(.+)$/;
const UNTIL_RE = /^until\s+(.+)$/;

/** A comma-separated item of a task's data, trimmed, with its span. */
interface DataItem {
  text: string;
  span: Span;
}

function splitDataItems(data: string, from: number): DataItem[] {
  const items: DataItem[] = [];
  let offset = 0;
  for (const raw of data.split(",")) {
    const lead = raw.length - raw.trimStart().length;
    const text = raw.trim();
    items.push({ text, span: { from: from + offset + lead, to: from + offset + lead + text.length } });
    offset += raw.length + 1;
  }
  return items;
}

/** The ids of `after a b` or `until a b`. */
function splitIds(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

/** Read the start item of a task (`2024-01-01`, `after a b`). */
export function readTaskStart(text: string): TaskStart {
  const after = AFTER_RE.exec(text);
  return after ? { type: "after", ids: splitIds(after[1]) } : { type: "date", text };
}

/** Read the end item of a task (`2024-01-31`, `5d`, `until b`). */
export function readTaskEnd(text: string): TaskEnd {
  const until = UNTIL_RE.exec(text);
  if (until) return { type: "until", ids: splitIds(until[1]) };
  const duration = parseDuration(text);
  if (duration) return { type: "duration", text, duration };
  return { type: "date", text };
}

/** Describe a date format for messages: "a date like 2024-01-31 (dateFormat YYYY-MM-DD)". */
function describeDateFormat(format: DateFormat): string {
  const example = format.source.replace(/YYYY/g, "2024").replace(/MM/g, "01").replace(/DD/g, "31").replace(/HH/g, "09").replace(/mm/g, "30").replace(/ss/g, "00");
  return `a date like ${example} (dateFormat ${format.source})`;
}

/** Parse Mermaid Gantt text into a model with source spans and resolved dates. */
export function parseGanttDiagram(source: string): GanttDiagram {
  const diagnostics: Diagnostic[] = [];
  const sections: GanttSection[] = [];
  const tasks: GanttTask[] = [];
  const excludes: DataItem[] = [];
  const includes: DataItem[] = [];
  const excludeSpans: Span[] = [];
  let title: string | null = null;
  let titleSpan: Span | null = null;
  let dateFormat: DateFormat | null = DEFAULT_DATE_FORMAT;
  let dateFormatSpan: Span | null = null;
  let axisFormat = DEFAULT_AXIS_FORMAT;
  let tickInterval: GanttDiagram["tickInterval"] = null;
  let weekStart = 0;
  let inclusiveEndDates = false;
  let topAxis = false;
  let headerEnd = -1;
  const days = createDayRules();

  const report = (span: Span, message: string, severity: Diagnostic["severity"] = "error"): void => {
    diagnostics.push({ from: span.from, to: Math.max(span.to, span.from + 1), severity, message });
  };

  const lines = splitLines(source);
  let sawContent = false;
  for (let index = skipFrontMatter(lines); index < lines.length; index++) {
    const line = lines[index];
    const { text } = line;
    const lineSpan = { from: line.from, to: line.to };
    if (text === "" || text.startsWith("%%") || text.startsWith("```")) continue;

    if (headerEnd < 0 && !sawContent && /^gantt$/.test(text)) {
      headerEnd = line.to;
      continue;
    }
    if (!sawContent && headerEnd < 0) report(lineSpan, "The first line should be `gantt`.", "warning");
    sawContent = true;

    if (ACCESSIBILITY_RE.test(text)) continue;
    if (ACC_DESCR_BLOCK_RE.test(text)) {
      // Skip to the closing brace (on this line or a later one).
      if (!text.includes("}")) {
        while (index + 1 < lines.length) {
          index++;
          if (lines[index].text.includes("}")) break;
        }
      }
      continue;
    }
    if (text === "inclusiveEndDates") {
      inclusiveEndDates = true;
      continue;
    }
    if (text === "topAxis") {
      topAxis = true;
      continue;
    }

    let match = KEYWORD_RE.exec(text);
    if (match) {
      const keyword = match[1];
      const value = match[2] ?? "";
      const valueSpan = createSpan(line.from, match.indices![2]);
      switch (keyword) {
        case "title":
          title = decodeMermaidText(value) || null;
          titleSpan = lineSpan;
          continue;
        case "dateFormat":
          dateFormat = compileDateFormat(value);
          dateFormatSpan = lineSpan;
          if (!dateFormat) report(valueSpan, "This editor cannot read this date format. Use Day.js tokens such as YYYY, MM, DD, HH, mm, ss (e.g. `dateFormat YYYY-MM-DD`).");
          continue;
        case "axisFormat":
          axisFormat = value || DEFAULT_AXIS_FORMAT;
          continue;
        case "tickInterval":
          tickInterval = parseTickInterval(value);
          if (!tickInterval) report(valueSpan, "Expected a tick interval such as `1day`, `2week` or `1month` (units: millisecond, second, minute, hour, day, week, month).");
          continue;
        case "excludes":
        case "includes":
          (keyword === "excludes" ? excludes : includes).push(
            ...splitDataItems(value.replace(/\s+/g, ","), 0)
              .filter((item) => item.text)
              .map((item) => ({ text: item.text, span: lineSpan })),
          );
          if (keyword === "excludes") excludeSpans.push(lineSpan);
          continue;
        case "weekday": {
          const day = findWeekday(value);
          if (day < 0) report(valueSpan, "Expected a weekday such as `monday`.");
          else weekStart = day;
          continue;
        }
        case "weekend":
          if (/^friday$/i.test(value)) days.weekend = [5, 6];
          else if (/^saturday$/i.test(value)) days.weekend = [6, 0];
          else report(valueSpan, "The weekend starts on `friday` or `saturday`.");
          continue;
        case "todayMarker":
          // The today line is not drawn (downloads must not depend on the date), so its style does not matter.
          continue;
        case "section": {
          if (!value) {
            report(lineSpan, "A section needs a name: `section Design`.");
            continue;
          }
          sections.push({ key: `s${sections.length}`, name: decodeMermaidText(value), nameSpan: valueSpan, span: lineSpan });
          continue;
        }
        case "click":
          report(lineSpan, "Links and callbacks (`click`) are kept in the text but not used by this editor.", "warning");
          continue;
      }
    }

    if (/^displayMode\b/.test(text)) {
      report(lineSpan, "The compact display mode is kept in the text; this editor draws one row per task.", "warning");
      continue;
    }

    match = TASK_RE.exec(text);
    if (match) {
      const indices = match.indices!;
      const nameSpan = createSpan(line.from, indices[1]);
      const rawData = match[2];
      const lead = rawData.length - rawData.trimStart().length;
      const dataText = rawData.trim();
      const dataFrom = line.from + indices[2]![0] + lead;
      const dataSpan = { from: dataFrom, to: dataFrom + dataText.length };
      const items = dataText ? splitDataItems(dataText, dataFrom) : [];
      const tags: TaskTag[] = [];
      while (items.length && TASK_TAGS.includes(items[0].text as TaskTag)) tags.push(items.shift()!.text as TaskTag);
      const task: GanttTask = {
        key: `t${tasks.length}`,
        name: decodeMermaidText(match[1].trim()),
        nameSpan,
        dataSpan,
        span: lineSpan,
        tags,
        taskId: null,
        start: { type: "previous" },
        end: { type: "duration", text: "0d", duration: { amount: 0, unit: "d" } },
        startSpan: null,
        endSpan: null,
        section: sections.at(-1)?.key ?? null,
        startTime: null,
        endTime: null,
        renderEndTime: null,
      };
      if (items.some((item) => !item.text) || items.length === 0 || items.length > 3) {
        report(
          dataSpan.from < dataSpan.to ? dataSpan : lineSpan,
          items.length > 3
            ? "Too many items: a task has at most an id, a start and an end or duration (`Task :t1, 2024-01-01, 3d`), after its tags."
            : "Expected a duration or an end after the colon, such as `Task :3d` or `Task :2024-01-01, 3d`.",
        );
        task.end = { type: "until", ids: [] };
      } else {
        if (items.length === 3) {
          const id = items.shift()!;
          task.taskId = id.text;
          if (/[\s]/.test(id.text)) report(id.span, "A task id cannot contain spaces.");
        }
        if (items.length === 2) {
          const start = items.shift()!;
          task.start = readTaskStart(start.text);
          task.startSpan = start.span;
        }
        const end = items[0];
        task.end = readTaskEnd(end.text);
        task.endSpan = end.span;
      }
      tasks.push(task);
      continue;
    }

    report(lineSpan, "Cannot read this line. Expected a task such as `Design :2024-01-01, 5d`, a `section`, or a setting such as `dateFormat`.");
  }

  // Excluded and included days (dates in the chart's format, or YYYY-MM-DD).
  const readDay = (item: DataItem): number | null => {
    const time = (dateFormat && parseDate(item.text, dateFormat)) ?? parseDate(item.text, DEFAULT_DATE_FORMAT);
    return time === null ? null : getDayStart(time);
  };
  for (const item of excludes) {
    const lower = item.text.toLowerCase();
    if (lower === "weekends") days.weekends = true;
    else if (findWeekday(lower) >= 0) days.weekdays.add(findWeekday(lower));
    else {
      const day = readDay(item);
      if (day === null) report(item.span, `Cannot exclude “${item.text}”: expected \`weekends\`, a weekday such as \`friday\`, or a date.`);
      else days.dates.add(day);
    }
  }
  for (const item of includes) {
    const day = readDay(item);
    if (day === null) report(item.span, `Cannot include “${item.text}”: expected a date.`);
    else days.included.add(day);
  }

  resolveTaskDates(tasks, dateFormat, days, inclusiveEndDates, report);

  return {
    kind: "gantt",
    title,
    titleSpan,
    dateFormat,
    dateFormatSpan,
    axisFormat,
    tickInterval,
    weekStart,
    days,
    excludeSpans,
    inclusiveEndDates,
    topAxis,
    sections,
    tasks,
    diagnostics,
    headerEnd,
  };
}

/**
 * Work out every task's start and end. Tasks may depend on tasks further
 * down, so this repeats until nothing changes; what is left depends on
 * itself. A task whose dates depend on a task with an error stays without
 * dates and without a message of its own.
 */
function resolveTaskDates(
  tasks: GanttTask[],
  dateFormat: DateFormat | null,
  days: GanttDiagram["days"],
  inclusiveEndDates: boolean,
  report: (span: Span, message: string, severity?: Diagnostic["severity"]) => void,
): void {
  const byId = new Map<string, GanttTask>();
  for (const task of tasks) {
    if (!task.taskId) continue;
    if (byId.has(task.taskId)) report(task.span, `The id ${task.taskId} is used by an earlier task; references go to that one.`, "warning");
    else byId.set(task.taskId, task);
  }
  const failed = new Set<GanttTask>();
  const done = new Set<GanttTask>();
  const fail = (task: GanttTask, span: Span | null, message: string | null): void => {
    failed.add(task);
    if (message) report(span ?? task.span, message);
  };
  /** Times of the tasks with these ids: null to wait, undefined when one cannot be had (already reported). */
  const collect = (task: GanttTask, ids: string[], span: Span | null, pick: (t: GanttTask) => number): number[] | null | undefined => {
    const times: number[] = [];
    for (const id of ids) {
      const other = byId.get(id);
      if (!other) {
        fail(task, span, `There is no task with the id ${id}.`);
        return undefined;
      }
      if (failed.has(other)) {
        fail(task, null, null);
        return undefined;
      }
      if (!done.has(other)) return null;
      times.push(pick(other));
    }
    return times;
  };
  const readDate = (task: GanttTask, text: string, span: Span | null): number | null => {
    if (!dateFormat) {
      fail(task, null, null);
      return null;
    }
    const time = parseDate(text, dateFormat);
    if (time === null) fail(task, span, `Expected ${describeDateFormat(dateFormat)} or \`after <task id>\`, not “${text}”.`);
    return time;
  };

  let progress = true;
  while (progress) {
    progress = false;
    for (let i = 0; i < tasks.length; i++) {
      const task = tasks[i];
      if (done.has(task) || failed.has(task)) continue;
      if (task.end.type === "until" && task.end.ids.length === 0) {
        fail(task, null, null);
        progress = true;
        continue;
      }
      let start: number | null;
      if (task.start.type === "date") {
        start = readDate(task, task.start.text, task.startSpan);
        if (start === null) {
          progress = true;
          continue;
        }
      } else if (task.start.type === "previous") {
        const previous = tasks[i - 1];
        if (!previous) {
          fail(task, task.span, "The first task needs a start date, such as `Task :2024-01-01, 3d`.");
          progress = true;
          continue;
        }
        if (failed.has(previous)) {
          fail(task, null, null);
          progress = true;
          continue;
        }
        if (!done.has(previous)) continue;
        start = previous.endTime!;
      } else {
        const ends = collect(task, task.start.ids, task.startSpan, (t) => t.endTime!);
        if (ends === undefined) {
          progress = true;
          continue;
        }
        if (ends === null) continue;
        start = Math.max(...ends);
      }

      let end: number;
      let renderEnd: number;
      if (task.end.type === "date") {
        const time = readDate(task, task.end.text, task.endSpan);
        if (time === null) {
          progress = true;
          continue;
        }
        end = renderEnd = inclusiveEndDates ? time + DAY : time;
      } else if (task.end.type === "duration") {
        ({ end, renderEnd } = extendForExcludedDays(start, addDuration(start, task.end.duration), days));
      } else {
        const starts = collect(task, task.end.ids, task.endSpan, (t) => t.startTime!);
        if (starts === undefined) {
          progress = true;
          continue;
        }
        if (starts === null) continue;
        end = renderEnd = Math.min(...starts);
      }
      if (end < start) {
        report(task.endSpan ?? task.span, `“${task.name}” would end before it starts; it is drawn as a point in time.`, "warning");
        end = renderEnd = start;
      }
      task.startTime = start;
      task.endTime = end;
      task.renderEndTime = Math.max(start, Math.min(renderEnd, end));
      done.add(task);
      progress = true;
    }
  }
  for (const task of tasks) {
    if (done.has(task) || failed.has(task)) continue;
    report(task.span, `“${task.name}” depends on itself through \`after\` or \`until\`.`);
  }
}
