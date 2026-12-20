/**
 * Canvas edits of a Gantt chart, written back into the Mermaid text. Each
 * function takes the text and its parse and returns new text; only the
 * statements involved change, and a task's data after the colon is printed
 * again as `tags, id, start, end`.
 */
import { encodeMermaidText } from "../common/source";
import { appendStatements, applyReplacements, createStatementRemoval, getLineIndent } from "../uml/edits";
import type { Span } from "../uml/model";
import { countIncludedDays, DAY, formatDate, HOUR, MINUTE, parseDuration, SECOND } from "./dates";
import { findTaskById, TASK_TAGS, type GanttDiagram, type GanttSection, type GanttTask, type TaskEnd, type TaskStart, type TaskTag } from "./model";
import { parseGanttDiagram } from "./parser";

const HEADER = "gantt";

/** What is written after a task's colon. */
export interface TaskData {
  tags: TaskTag[];
  taskId: string | null;
  start: TaskStart;
  end: TaskEnd;
}

interface Replacement {
  from: number;
  to: number;
  insert: string;
}

/* ------------------------------------------------------------------ */
/* Names, ids and printing                                             */
/* ------------------------------------------------------------------ */

/** Whether a task or section name can be written (Mermaid ends names at `:` and comments at `#` or `;`). */
export function checkValidName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && !/[:#;\n]/.test(trimmed);
}

/** Whether a word can be a task id: no tag, keyword, duration or space. */
export function checkValidTaskId(id: string): boolean {
  return /^[A-Za-z_][\w-]*$/.test(id) && !TASK_TAGS.includes(id as TaskTag) && id !== "after" && id !== "until" && !parseDuration(id);
}

/** A fresh id from a task name: `Design review` → `design-review`, `design-review-2`, ... */
export function createUniqueTaskId(diagram: GanttDiagram, name: string): string {
  let base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/, "");
  if (!checkValidTaskId(base)) base = base ? `task-${base}` : "task";
  const taken = new Set(diagram.tasks.map((t) => t.taskId));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** A name that is not taken yet: `New task`, `New task 2`, ... */
export function createUniqueTaskName(diagram: GanttDiagram, base = "New task"): string {
  const taken = new Set(diagram.tasks.map((t) => t.name));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
}

export function formatTaskStart(start: TaskStart): string {
  if (start.type === "after") return `after ${start.ids.join(" ")}`;
  return start.type === "date" ? start.text : "";
}

export function formatTaskEnd(end: TaskEnd): string {
  if (end.type === "until") return `until ${end.ids.join(" ")}`;
  return end.text;
}

/** The data after a task's colon. An id needs a written start (Mermaid reads two items as start and end). */
export function formatTaskData(data: TaskData): string {
  const items: string[] = [...data.tags];
  if (data.taskId && data.start.type !== "previous") items.push(data.taskId);
  if (data.start.type !== "previous") items.push(formatTaskStart(data.start));
  items.push(formatTaskEnd(data.end));
  return items.join(", ");
}

function getTaskData(task: GanttTask): TaskData {
  return { tags: task.tags, taskId: task.taskId, start: task.start, end: task.end };
}

/** A task's start written as the date it has now (to keep it in place when what it follows changes). */
function createDateStart(diagram: GanttDiagram, time: number | null): TaskStart | null {
  if (time === null || !diagram.dateFormat) return null;
  return { type: "date", text: formatDate(time, diagram.dateFormat) };
}

/** The duration to write for a span of time, in the finest unit of the date format (days skip excluded days). */
export function createDurationEnd(diagram: GanttDiagram, start: number, end: number): TaskEnd {
  const step = diagram.dateFormat?.step ?? DAY;
  let text: string;
  if (step >= DAY) text = `${Math.max(0, Math.round(countIncludedDays(start, end, diagram.days)))}d`;
  else if (step >= HOUR) text = `${Number(((end - start) / HOUR).toFixed(3))}h`;
  else if (step >= MINUTE) text = `${Number(((end - start) / MINUTE).toFixed(3))}m`;
  else if (step >= SECOND) text = `${Number(((end - start) / SECOND).toFixed(3))}s`;
  else text = `${Math.round(end - start)}ms`;
  return { type: "duration", text, duration: parseDuration(text)! };
}

/** The replacement that prints a task's data again. */
function createDataReplacement(task: GanttTask, data: TaskData): Replacement {
  return { from: task.dataSpan.from, to: task.dataSpan.to, insert: formatTaskData(data) };
}

/** Give a task with an id a written start (its current date), as Mermaid needs one. */
function completeStart(diagram: GanttDiagram, task: GanttTask, data: TaskData): TaskData {
  if (!data.taskId || data.start.type !== "previous") return data;
  const start = createDateStart(diagram, task.startTime);
  return start ? { ...data, start } : { ...data, taskId: null };
}

/* ------------------------------------------------------------------ */
/* Inserting lines                                                     */
/* ------------------------------------------------------------------ */

/** Insert a line after the line holding `offset`, with `indent`. */
function insertLineAfter(text: string, offset: number, line: string, indent: string): string {
  const end = text.indexOf("\n", offset);
  if (end < 0) return `${text}\n${indent}${line}`;
  return `${text.slice(0, end)}\n${indent}${line}${text.slice(end)}`;
}

/** Indentation of task lines: that of an existing task, else one step more than the sections. */
function detectTaskIndent(text: string, diagram: GanttDiagram, section: GanttSection | null): string {
  const sibling = diagram.tasks.find((t) => t.section === (section?.key ?? null)) ?? diagram.tasks[0];
  if (sibling) return getLineIndent(text, sibling.span.from);
  if (section) return getLineIndent(text, section.span.from) + "  ";
  return diagram.headerEnd >= 0 ? getLineIndent(text, diagram.headerEnd) + "  " : "  ";
}

/** The last statement of the chart (task or section), or null. */
function findLastStatement(diagram: GanttDiagram): Span | null {
  const spans = [...diagram.tasks.map((t) => t.span), ...diagram.sections.map((s) => s.span)];
  return spans.sort((a, b) => b.from - a.from)[0] ?? null;
}

/** Insert a task line at the end of a section (or of the tasks before the first section), or after another task. */
function insertTaskLine(text: string, diagram: GanttDiagram, line: string, sectionKey: string | null, afterKey: string | null = null): string {
  const section = diagram.sections.find((s) => s.key === sectionKey) ?? null;
  const after = afterKey ? diagram.tasks.find((t) => t.key === afterKey) : undefined;
  if (after) return insertLineAfter(text, after.span.to, line, getLineIndent(text, after.span.from));
  const indent = detectTaskIndent(text, diagram, section);
  const inSection = diagram.tasks.filter((t) => t.section === (section?.key ?? null));
  if (inSection.length) return insertLineAfter(text, inSection.at(-1)!.span.to, line, indent);
  if (section) return insertLineAfter(text, section.span.to, line, indent);
  // No section: before the first section, else at the end.
  const firstSection = diagram.sections[0];
  if (firstSection) {
    const lineStart = firstSection.span.from - getLineIndent(text, firstSection.span.from).length;
    return `${text.slice(0, lineStart)}${indent}${line}\n${text.slice(lineStart)}`;
  }
  return appendStatements(text, diagram.headerEnd, [line], HEADER);
}

/** Insert a setting such as `excludes weekends` after `dateFormat` (or `title`, or the header). */
function insertSetting(text: string, diagram: GanttDiagram, line: string): string {
  const anchor = diagram.dateFormatSpan ?? diagram.titleSpan;
  if (anchor) return insertLineAfter(text, anchor.to, line, getLineIndent(text, anchor.from));
  if (diagram.headerEnd >= 0) {
    const first = [...diagram.tasks, ...diagram.sections].sort((a, b) => a.span.from - b.span.from)[0];
    const indent = first ? getLineIndent(text, first.span.from) : getLineIndent(text, diagram.headerEnd) + "  ";
    return insertLineAfter(text, diagram.headerEnd, line, indent);
  }
  return appendStatements(text, diagram.headerEnd, [line], HEADER);
}

/* ------------------------------------------------------------------ */
/* Tasks and sections                                                  */
/* ------------------------------------------------------------------ */

export interface NewTask {
  name: string;
  data: TaskData;
  /** The section to add it to (at its end); ignored when `after` is given. */
  section: string | null;
  /** Insert right after this task (key). */
  after?: string | null;
}

export function addTask(text: string, diagram: GanttDiagram, task: NewTask): string {
  const line = `${encodeMermaidText(task.name)} :${formatTaskData(task.data)}`;
  return insertTaskLine(text, diagram, line, task.section, task.after ?? null);
}

/** Add a section at the end, with the indentation of the other sections. */
export function addSection(text: string, diagram: GanttDiagram, name: string): string {
  const line = `section ${encodeMermaidText(name)}`;
  const last = findLastStatement(diagram);
  if (!last) return appendStatements(text, diagram.headerEnd, [line], HEADER);
  const lastSection = diagram.sections.at(-1);
  const indent = lastSection ? getLineIndent(text, lastSection.span.from) : getLineIndent(text, last.from);
  return insertLineAfter(text, last.to, line, indent);
}

export function renameTask(text: string, task: GanttTask, name: string): string {
  return applyReplacements(text, [{ ...task.nameSpan, insert: encodeMermaidText(name) }]);
}

export function renameSection(text: string, section: GanttSection, name: string): string {
  return applyReplacements(text, [{ ...section.nameSpan, insert: encodeMermaidText(name) }]);
}

/**
 * Change a task's tags, id, start or end. A new id is written into every
 * `after` and `until` that named the old one.
 */
export function updateTask(text: string, diagram: GanttDiagram, task: GanttTask, patch: Partial<TaskData>): string {
  const data = completeStart(diagram, task, { ...getTaskData(task), ...patch });
  const replacements = [createDataReplacement(task, data)];
  const oldId = task.taskId;
  if (oldId && patch.taskId !== undefined && patch.taskId !== oldId && findTaskById(diagram, oldId) === task) {
    const rename = (ids: string[]): string[] => (patch.taskId ? ids.map((id) => (id === oldId ? patch.taskId! : id)) : ids);
    for (const other of diagram.tasks) {
      if (other === task) continue;
      const start = other.start.type === "after" && other.start.ids.includes(oldId) ? { ...other.start, ids: rename(other.start.ids) } : other.start;
      const end = other.end.type === "until" && other.end.ids.includes(oldId) ? { ...other.end, ids: rename(other.end.ids) } : other.end;
      if (start !== other.start || end !== other.end) replacements.push(createDataReplacement(other, { ...getTaskData(other), start, end }));
    }
  }
  return applyReplacements(text, replacements);
}

/** Move a task to start at `start` (a written date); an end date moves along, so the length stays. */
export function moveTaskStart(text: string, diagram: GanttDiagram, task: GanttTask, start: number): string {
  if (!diagram.dateFormat || task.startTime === null) return text;
  const startData: TaskStart = { type: "date", text: formatDate(start, diagram.dateFormat) };
  let end = task.end;
  if (end.type === "date" && task.endTime !== null) {
    const shifted = task.endTime + (start - task.startTime) - (diagram.inclusiveEndDates ? DAY : 0);
    end = { type: "date", text: formatDate(shifted, diagram.dateFormat) };
  }
  return applyReplacements(text, [createDataReplacement(task, { ...getTaskData(task), start: startData, end })]);
}

/** Let a task end at `end`: an end date changes, anything else becomes a duration. */
export function setTaskEnd(text: string, diagram: GanttDiagram, task: GanttTask, end: number): string {
  if (!diagram.dateFormat || task.startTime === null) return text;
  const endData: TaskEnd =
    task.end.type === "date"
      ? { type: "date", text: formatDate(end - (diagram.inclusiveEndDates ? DAY : 0), diagram.dateFormat) }
      : createDurationEnd(diagram, task.startTime, end);
  return applyReplacements(text, [createDataReplacement(task, { ...getTaskData(task), end: endData })]);
}

/** Whether `task` starts or ends, directly or not, relative to `other` (so `other` cannot follow `task`). */
export function checkDependsOn(diagram: GanttDiagram, task: GanttTask, other: GanttTask): boolean {
  const seen = new Set<GanttTask>();
  const visit = (t: GanttTask): boolean => {
    if (t === other) return true;
    if (seen.has(t)) return false;
    seen.add(t);
    const index = diagram.tasks.indexOf(t);
    const previous = t.start.type === "previous" ? diagram.tasks[index - 1] : undefined;
    const ids = [...(t.start.type === "after" ? t.start.ids : []), ...(t.end.type === "until" ? t.end.ids : [])];
    return [...ids.map((id) => findTaskById(diagram, id)), previous].some((next) => !!next && visit(next));
  };
  return visit(task);
}

/**
 * Let `to` start after `from`. `from` gets an id if it has none; `to` keeps its
 * length (an end date becomes a duration).
 */
export function addDependency(text: string, diagram: GanttDiagram, from: GanttTask, to: GanttTask): string {
  const replacements: Replacement[] = [];
  let id = from.taskId;
  if (!id || findTaskById(diagram, id) !== from) {
    id = createUniqueTaskId(diagram, from.name);
    replacements.push(createDataReplacement(from, completeStart(diagram, from, { ...getTaskData(from), taskId: id })));
  }
  let end = to.end;
  if (end.type !== "duration" && to.startTime !== null && to.endTime !== null) end = createDurationEnd(diagram, to.startTime, to.endTime);
  replacements.push(createDataReplacement(to, { ...getTaskData(to), start: { type: "after", ids: [id] }, end }));
  return applyReplacements(text, replacements);
}

/**
 * Delete tasks (and other statements such as a section line). Tasks that
 * referred to a deleted one keep their dates: the id is dropped from their
 * `after`/`until`, and when nothing is left there, the date is written.
 */
export function deleteTasks(text: string, diagram: GanttDiagram, tasks: GanttTask[], extra: Span[] = []): string {
  const deleted = new Set(tasks);
  const deletedIds = new Set(tasks.map((t) => t.taskId).filter((id): id is string => !!id && findTaskById(diagram, id) !== undefined));
  const replacements: Replacement[] = [...tasks.map((t) => createStatementRemoval(text, t.span)), ...extra.map((s) => createStatementRemoval(text, s))];
  diagram.tasks.forEach((task, index) => {
    if (deleted.has(task)) return;
    let { start, end } = task;
    if (start.type === "after" && start.ids.some((id) => deletedIds.has(id))) {
      const ids = start.ids.filter((id) => !deletedIds.has(id));
      start = ids.length ? { type: "after", ids } : (createDateStart(diagram, task.startTime) ?? start);
    } else if (start.type === "previous" && deleted.has(diagram.tasks[index - 1])) {
      // It followed a deleted task: it keeps its date instead of moving up to the task before.
      start = createDateStart(diagram, task.startTime) ?? start;
    }
    if (end.type === "until" && end.ids.some((id) => deletedIds.has(id))) {
      const ids = end.ids.filter((id) => !deletedIds.has(id));
      end = ids.length ? { type: "until", ids } : task.startTime !== null && task.endTime !== null ? createDurationEnd(diagram, task.startTime, task.endTime) : end;
    }
    if (start !== task.start || end !== task.end) replacements.push(createDataReplacement(task, completeStart(diagram, task, { ...getTaskData(task), start, end })));
  });
  return applyReplacements(text, replacements);
}

/** Delete a section with its tasks. */
export function deleteSection(text: string, diagram: GanttDiagram, section: GanttSection): string {
  return deleteTasks(
    text,
    diagram,
    diagram.tasks.filter((t) => t.section === section.key),
    [section.span],
  );
}

/** A task's statement, with its data printed again when `data` is given. */
function getTaskStatement(text: string, task: GanttTask, data: TaskData | null): string {
  if (!data) return text.slice(task.span.from, task.span.to);
  return text.slice(task.span.from, task.dataSpan.from) + formatTaskData(data) + text.slice(task.dataSpan.to, task.span.to);
}

/**
 * Move a task one statement up or down: past another task, or past a section
 * line into the neighboring section. A task that becomes the first one gets
 * its start date written.
 */
export function moveTask(text: string, diagram: GanttDiagram, task: GanttTask, direction: -1 | 1): string {
  const statements: ({ type: "task"; task: GanttTask } | { type: "section"; section: GanttSection })[] = [
    ...diagram.tasks.map((t) => ({ type: "task" as const, task: t })),
    ...diagram.sections.map((s) => ({ type: "section" as const, section: s })),
  ].sort((a, b) => (a.type === "task" ? a.task.span.from : a.section.span.from) - (b.type === "task" ? b.task.span.from : b.section.span.from));
  const index = statements.findIndex((s) => s.type === "task" && s.task === task);
  const neighbor = statements[index + direction];
  if (index < 0 || !neighbor) return text;
  const taskIndex = diagram.tasks.indexOf(task);
  let taskData: TaskData | null = null;
  let neighborData: TaskData | null = null;
  if (neighbor.type === "task") {
    // Swapping with the first task: whichever task becomes first needs a written start.
    const becomesFirst = direction < 0 ? taskIndex === 1 : taskIndex === 0;
    if (becomesFirst) {
      const first = direction < 0 ? task : neighbor.task;
      if (first.start.type === "previous") {
        const start = createDateStart(diagram, first.startTime);
        if (start) {
          if (first === task) taskData = { ...getTaskData(task), start };
          else neighborData = { ...getTaskData(neighbor.task), start };
        }
      }
    }
  }
  // Whole lines change places, so each keeps its own indentation.
  const neighborSpan = neighbor.type === "task" ? neighbor.task.span : neighbor.section.span;
  const taskLine = { from: task.span.from - getLineIndent(text, task.span.from).length, to: task.span.to };
  const neighborLine = { from: neighborSpan.from - getLineIndent(text, neighborSpan.from).length, to: neighborSpan.to };
  const taskText = getLineIndent(text, task.span.from) + getTaskStatement(text, task, taskData);
  const neighborText = getLineIndent(text, neighborSpan.from) + (neighbor.type === "task" ? getTaskStatement(text, neighbor.task, neighborData) : text.slice(neighborSpan.from, neighborSpan.to));
  return applyReplacements(text, [
    { ...taskLine, insert: neighborText },
    { ...neighborLine, insert: taskText },
  ]);
}

/** Move a task to the end of another section (null: before the first section). Its start date is written, so it stays where it is. */
export function moveTaskToSection(text: string, diagram: GanttDiagram, task: GanttTask, sectionKey: string | null): string {
  if (task.section === sectionKey) return text;
  let data = getTaskData(task);
  if (data.start.type === "previous") data = { ...data, start: createDateStart(diagram, task.startTime) ?? data.start };
  const line = `${text.slice(task.nameSpan.from, task.nameSpan.to)} :${formatTaskData(data)}`;
  const removed = deleteTasks(text, diagram, [task]);
  return insertTaskLine(removed, parseGanttDiagram(removed), line, sectionKey);
}

/** Add or remove `excludes weekends`. */
export function toggleExcludeWeekends(text: string, diagram: GanttDiagram): string {
  if (!diagram.days.weekends) return insertSetting(text, diagram, "excludes weekends");
  const replacements: Replacement[] = [];
  for (const span of diagram.excludeSpans) {
    const statement = text.slice(span.from, span.to);
    const items = statement
      .replace(/^excludes\s*/, "")
      .split(/[\s,]+/)
      .filter(Boolean);
    const rest = items.filter((item) => item.toLowerCase() !== "weekends");
    if (rest.length === items.length) continue;
    replacements.push(rest.length ? { ...span, insert: `excludes ${rest.join(", ")}` } : createStatementRemoval(text, span));
  }
  return applyReplacements(text, replacements);
}
