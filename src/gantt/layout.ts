/**
 * Layout of a Gantt chart, computed from the text alone (nothing is stored):
 * one row per task in text order, section bands behind them, a time scale
 * that fits the whole chart into about 1000px, and axis ticks.
 */
import type { Rect } from "../layout/layout";
import { DIAGRAM_FONT_FAMILY, measureTextWidth } from "../layout/metrics";
import {
  AUTO_TICK_INTERVALS,
  checkExcluded,
  checkHasExclusions,
  DAY,
  formatAxisLabel,
  getAxisResolution,
  getDayStart,
  getTickIntervalLength,
  listTicks,
} from "./dates";
import { listRowTasks, type GanttDiagram, type GanttSection, type GanttTask } from "./model";

export const TASK_FONT = `400 13px ${DIAGRAM_FONT_FAMILY}`;
export const SECTION_FONT = `600 13px ${DIAGRAM_FONT_FAMILY}`;
export const AXIS_FONT = `400 11.5px ${DIAGRAM_FONT_FAMILY}`;
export const ROW_HEIGHT = 32;
export const BAR_HEIGHT = 20;
export const AXIS_HEIGHT = 30;
export const GUTTER_PAD = 16;
export const LABEL_GAP = 6;
/** Width the time scale aims for. */
const TARGET_WIDTH = 1000;
const MIN_PX_PER_DAY = 2;
/** Width of the grip at the end of a bar that changes its end. */
export const GRIP_WIDTH = 10;

/** Times to x and back. */
export interface GanttScale {
  /** The time at `left`. */
  origin: number;
  pxPerMs: number;
  /** Left edge of the time area (right of the section names). */
  left: number;
}

export function getX(scale: GanttScale, time: number): number {
  return scale.left + (time - scale.origin) * scale.pxPerMs;
}

export function getTime(scale: GanttScale, x: number): number {
  return scale.origin + (x - scale.left) / scale.pxPerMs;
}

export interface TaskLayout {
  task: GanttTask;
  /** Top of the task's row. */
  y: number;
  /** The bar (for a milestone, the diamond's box); null when the task has no dates. */
  bar: Rect | null;
  milestone: boolean;
  label: { x: number; y: number; anchor: "middle" | "start"; inside: boolean };
  labelRect: Rect;
}

export interface RowLayout {
  y: number;
  /** Section key, or null before the first section. */
  section: string | null;
  /** Task key, or null for the empty row of an empty section. */
  task: string | null;
}

export interface SectionLayout {
  section: GanttSection;
  y: number;
  height: number;
  /** Alternate bands are tinted. */
  tinted: boolean;
  labelRect: Rect;
}

/** A `vert` task: a vertical line across the chart. */
export interface MarkerLayout {
  task: GanttTask;
  x: number;
}

export interface GanttLayout {
  scale: GanttScale;
  /** Right edge of the chart (bands, grid). */
  right: number;
  rowsTop: number;
  rowsBottom: number;
  rows: RowLayout[];
  tasks: TaskLayout[];
  sections: SectionLayout[];
  ticks: { x: number; label: string }[];
  /** Baseline of the axis labels. */
  axisLabelY: number;
  /** y of the axis line. */
  axisY: number;
  excluded: { x: number; width: number }[];
  markers: MarkerLayout[];
  /** Rects of selectable things: `t<n>` (the bar), `end:t<n>` (the grip), `s<n>` (the section name). */
  rects: Map<string, Rect>;
}

/** A dragged task drawn at other times; the scale stays as it was while dragging. */
export interface GanttOverride {
  key: string;
  start: number;
  end: number;
}

export function getGripKey(taskKey: string): string {
  return `end:${taskKey}`;
}

/** The time range of everything that has dates. */
function getTimeRange(diagram: GanttDiagram): { from: number; to: number } | null {
  let from = Infinity;
  let to = -Infinity;
  for (const task of diagram.tasks) {
    if (task.startTime === null || task.endTime === null) continue;
    from = Math.min(from, task.startTime);
    to = Math.max(to, task.renderEndTime ?? task.endTime);
  }
  if (from === Infinity) return null;
  if (to <= from) to = from + Math.max(diagram.dateFormat?.step ?? DAY, 1) * 10;
  return { from, to };
}

/** The scale that fits the chart into about `TARGET_WIDTH`. */
export function createScale(diagram: GanttDiagram): GanttScale {
  const range = getTimeRange(diagram) ?? { from: 0, to: 30 * DAY };
  const sectionWidth = Math.max(0, ...diagram.sections.map((s) => measureTextWidth(s.name, SECTION_FONT)));
  const left = diagram.sections.length ? Math.ceil(sectionWidth) + GUTTER_PAD * 2 : GUTTER_PAD;
  const pxPerMs = Math.max(MIN_PX_PER_DAY / DAY, TARGET_WIDTH / (range.to - range.from));
  return { origin: range.from, pxPerMs, left };
}

export function computeGanttLayout(diagram: GanttDiagram, options: { scale?: GanttScale; override?: GanttOverride | null } = {}): GanttLayout {
  const scale = options.scale ?? createScale(diagram);
  const override = options.override ?? null;
  const range = getTimeRange(diagram);
  const rowsTop = diagram.topAxis ? AXIS_HEIGHT : 0;
  const rects = new Map<string, Rect>();

  // Rows: tasks in text order, one empty row for a section without tasks.
  const rowTasks = listRowTasks(diagram);
  const rows: RowLayout[] = [];
  const items = [...rowTasks.map((t) => ({ from: t.span.from, task: t, section: null as GanttSection | null })), ...diagram.sections.map((s) => ({ from: s.span.from, task: null, section: s }))].sort(
    (a, b) => a.from - b.from,
  );
  items.forEach((item, i) => {
    if (item.task) rows.push({ y: 0, section: item.task.section, task: item.task.key });
    else if (item.section && !items[i + 1]?.task) rows.push({ y: 0, section: item.section.key, task: null });
  });
  rows.forEach((row, i) => (row.y = rowsTop + i * ROW_HEIGHT));
  const rowsBottom = rowsTop + rows.length * ROW_HEIGHT;

  const tasks: TaskLayout[] = [];
  let right = getX(scale, range?.to ?? scale.origin);
  for (const row of rows) {
    if (!row.task) continue;
    const task = rowTasks.find((t) => t.key === row.task)!;
    const labelWidth = measureTextWidth(task.name, TASK_FONT);
    const baseline = row.y + ROW_HEIGHT / 2 + 4.5;
    const barY = row.y + (ROW_HEIGHT - BAR_HEIGHT) / 2;
    const milestone = task.tags.includes("milestone");
    const times = override?.key === task.key ? { start: override.start, end: override.end } : task.startTime !== null && task.endTime !== null ? { start: task.startTime, end: task.renderEndTime ?? task.endTime } : null;
    let bar: Rect | null = null;
    let label: TaskLayout["label"];
    if (!times) {
      label = { x: scale.left + 4, y: baseline, anchor: "start", inside: false };
    } else if (milestone) {
      const cx = getX(scale, times.start + (times.end - times.start) / 2);
      bar = { x: cx - BAR_HEIGHT / 2, y: barY, width: BAR_HEIGHT, height: BAR_HEIGHT };
      label = { x: bar.x + bar.width + LABEL_GAP, y: baseline, anchor: "start", inside: false };
    } else {
      const x1 = getX(scale, times.start);
      const x2 = Math.max(getX(scale, times.end), x1 + 2);
      bar = { x: x1, y: barY, width: x2 - x1, height: BAR_HEIGHT };
      const inside = labelWidth + 16 <= bar.width;
      label = inside ? { x: x1 + bar.width / 2, y: baseline, anchor: "middle", inside } : { x: x2 + LABEL_GAP, y: baseline, anchor: "start", inside };
      rects.set(getGripKey(task.key), { x: x2 - GRIP_WIDTH / 2, y: barY, width: GRIP_WIDTH, height: BAR_HEIGHT });
    }
    const labelX = label.anchor === "middle" ? label.x - labelWidth / 2 : label.x;
    const labelRect = { x: labelX, y: row.y + 6, width: labelWidth, height: ROW_HEIGHT - 12 };
    right = Math.max(right, labelRect.x + labelRect.width, bar ? bar.x + bar.width : 0);
    rects.set(task.key, bar ?? labelRect);
    tasks.push({ task, y: row.y, bar, milestone, label, labelRect });
  }
  right += GUTTER_PAD;

  const sections: SectionLayout[] = [];
  diagram.sections.forEach((section) => {
    const own = rows.filter((r) => r.section === section.key);
    if (!own.length) return;
    const y = own[0].y;
    const height = own.length * ROW_HEIGHT;
    const width = measureTextWidth(section.name, SECTION_FONT);
    const labelRect = { x: GUTTER_PAD, y: y + height / 2 - 10, width, height: 20 };
    rects.set(section.key, labelRect);
    sections.push({ section, y, height, tinted: sections.length % 2 === 0, labelRect });
  });

  // Axis ticks: the given interval, or the finest one whose labels neither overlap nor repeat.
  const ticks: GanttLayout["ticks"] = [];
  if (range) {
    let interval = diagram.tickInterval;
    if (!interval) {
      const sample = measureTextWidth(formatAxisLabel(range.from, diagram.axisFormat), AXIS_FONT);
      const resolution = getAxisResolution(diagram.axisFormat);
      interval = AUTO_TICK_INTERVALS.find((i) => getTickIntervalLength(i) >= resolution && getTickIntervalLength(i) * scale.pxPerMs >= sample + 18) ?? AUTO_TICK_INTERVALS.at(-1)!;
    }
    for (const time of listTicks(range.from, range.to, interval, diagram.weekStart)) ticks.push({ x: getX(scale, time), label: formatAxisLabel(time, diagram.axisFormat) });
  }
  const axisY = diagram.topAxis ? rowsTop : rowsBottom;
  const axisLabelY = diagram.topAxis ? rowsTop - 10 : rowsBottom + 18;

  // Excluded days, when a day is wide enough to see.
  const excluded: GanttLayout["excluded"] = [];
  if (range && checkHasExclusions(diagram.days) && scale.pxPerMs * DAY >= 2) {
    for (let day = getDayStart(range.from); day < range.to && excluded.length < 2000; day += DAY) {
      if (!checkExcluded(day, diagram.days)) continue;
      const x = getX(scale, day);
      excluded.push({ x, width: scale.pxPerMs * DAY });
    }
  }

  const markers = diagram.tasks.filter((t) => t.tags.includes("vert") && t.startTime !== null).map((task) => ({ task, x: getX(scale, task.startTime!) }));

  return { scale, right, rowsTop, rowsBottom, rows, tasks, sections, ticks, axisLabelY, axisY, excluded, markers, rects };
}

/** The row at height `y`, or null outside the rows. */
export function findRow(layout: GanttLayout, y: number): RowLayout | null {
  if (y < layout.rowsTop || y >= layout.rowsBottom) return null;
  return layout.rows[Math.floor((y - layout.rowsTop) / ROW_HEIGHT)] ?? null;
}

/** Round a time to the nearest step of the date format. */
export function snapTime(time: number, step: number): number {
  return Math.round(time / step) * step;
}
