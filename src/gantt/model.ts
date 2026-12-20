/**
 * Model of a Mermaid Gantt chart (`gantt`). As in the other models,
 * everything the canvas can change keeps the source span it came from; the
 * dates are resolved by the parser (all times in UTC milliseconds).
 */
import type { Diagnostic, Span } from "../uml/model";
import type { DateFormat, DayRules, Duration, TickInterval } from "./dates";

export type TaskTag = "active" | "done" | "crit" | "milestone" | "vert";

/** Tags in the order Mermaid reads them; they come first in a task's data. */
export const TASK_TAGS: TaskTag[] = ["active", "done", "crit", "milestone", "vert"];

/** Where a task starts: a date, after other tasks, or (nothing written) where the previous task ends. */
export type TaskStart = { type: "date"; text: string } | { type: "after"; ids: string[] } | { type: "previous" };

/** Where a task ends: a date, a duration from the start, or where other tasks start. */
export type TaskEnd = { type: "date"; text: string } | { type: "duration"; text: string; duration: Duration } | { type: "until"; ids: string[] };

export interface GanttTask {
  /** `t<n>`: the n-th task in the text. */
  key: string;
  name: string;
  nameSpan: Span;
  /** The data after the colon, trimmed. */
  dataSpan: Span;
  /** The whole statement. */
  span: Span;
  tags: TaskTag[];
  /** The id other tasks refer to (`after a1`), if written. */
  taskId: string | null;
  start: TaskStart;
  end: TaskEnd;
  /** Spans of the start and end items, for messages. */
  startSpan: Span | null;
  endSpan: Span | null;
  /** Enclosing section key, or null before the first section. */
  section: string | null;
  /** Resolved times; null when the dates cannot be worked out (the task then has an error). */
  startTime: number | null;
  endTime: number | null;
  /** Where the bar ends: before excluded days at its end. */
  renderEndTime: number | null;
}

export interface GanttSection {
  /** `s<n>`: the n-th section in the text. */
  key: string;
  name: string;
  nameSpan: Span;
  span: Span;
}

export interface GanttDiagram {
  kind: "gantt";
  title: string | null;
  /** The `title` statement. */
  titleSpan: Span | null;
  /** The `dateFormat` in effect (the default when missing), or null when it cannot be read. */
  dateFormat: DateFormat | null;
  dateFormatSpan: Span | null;
  axisFormat: string;
  tickInterval: TickInterval | null;
  /** First day of the week for weekly ticks (0 = Sunday). */
  weekStart: number;
  days: DayRules;
  /** The `excludes` statements. */
  excludeSpans: Span[];
  inclusiveEndDates: boolean;
  topAxis: boolean;
  sections: GanttSection[];
  /** In text order, with sections interleaved as `section`. */
  tasks: GanttTask[];
  diagnostics: Diagnostic[];
  /** Offset of the `gantt` header line end, or -1 if missing. */
  headerEnd: number;
}

export function findTask(diagram: GanttDiagram, key: string): GanttTask | undefined {
  return diagram.tasks.find((t) => t.key === key);
}

export function findTaskById(diagram: GanttDiagram, id: string): GanttTask | undefined {
  return diagram.tasks.find((t) => t.taskId === id);
}

export function findSection(diagram: GanttDiagram, key: string): GanttSection | undefined {
  return diagram.sections.find((s) => s.key === key);
}

/** Tasks drawn as rows: all but vertical markers. */
export function listRowTasks(diagram: GanttDiagram): GanttTask[] {
  return diagram.tasks.filter((t) => !t.tags.includes("vert"));
}

/** Ids of the tasks a task's start or end refers to. */
export function listReferencedIds(task: GanttTask): string[] {
  return [...(task.start.type === "after" ? task.start.ids : []), ...(task.end.type === "until" ? task.end.ids : [])];
}
