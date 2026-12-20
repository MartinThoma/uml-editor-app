/**
 * The diagram pane for Gantt charts. The layout follows from the dates in
 * the text, so nothing is stored: dragging a bar writes its new start date,
 * dragging its right end writes a new end or duration, and the connect
 * handle lets another task start `after` this one.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { DiagramCanvas, type CanvasMode, type InlineEdit, type Selection } from "../canvas/DiagramCanvas";
import { DAY, formatDate, HOUR, MINUTE, parseDate } from "../gantt/dates";
import {
  addDependency,
  addSection,
  addTask,
  checkDependsOn,
  checkValidName,
  checkValidTaskId,
  createUniqueTaskId,
  createUniqueTaskName,
  deleteSection,
  deleteTasks,
  moveTask,
  moveTaskStart,
  moveTaskToSection,
  renameSection,
  renameTask,
  setTaskEnd,
  toggleExcludeWeekends,
  updateTask,
  type TaskData,
} from "../gantt/edits";
import { GanttSvg } from "../gantt/GanttSvg";
import { BAR_HEIGHT, computeGanttLayout, findRow, getGripKey, getTime, getX, GRIP_WIDTH, snapTime, type GanttLayout, type GanttOverride } from "../gantt/layout";
import { findSection, findTask, findTaskById, listReferencedIds, type GanttDiagram, type GanttTask, type TaskEnd } from "../gantt/model";
import { parseGanttDiagram, readTaskEnd, readTaskStart } from "../gantt/parser";
import type { Point } from "../layout/layout";
import { SectionInspector, TaskInspector } from "../ui/GanttInspector";
import { IconSection, IconTask, IconWeekend } from "../ui/icons";
import { findDataTarget, useTextEdit, type PaneHandle, type PaneProps } from "./shared";

/** The grip at a bar's end comes first: it sits inside the task's group. */
const TARGETS = { "data-task-end": "task-end", "data-task-id": "task", "data-section-id": "section" };
const GRIP_PREFIX = getGripKey("");

const NAME_RULE = "A name cannot contain a colon, a semicolon or #.";

/** A new task's length: three days, or a few of the finest unit the date format writes. */
function createDefaultEnd(step: number): TaskEnd {
  const text = step >= DAY ? "3d" : step >= HOUR ? "2h" : step >= MINUTE ? "10m" : "10s";
  return readTaskEnd(text);
}

function getStep(diagram: GanttDiagram): number {
  return diagram.dateFormat?.step ?? DAY;
}

/** Today's date in the user's calendar (as a UTC day, like all chart times), for the first task of an empty chart. */
function getToday(): number {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

export const GanttPane = forwardRef<PaneHandle, PaneProps & { diagram: GanttDiagram }>(function GanttPane(props, ref) {
  const { doc, diagram, canvasRef, showToast, showInText } = props;
  const [selection, setSelectionState] = useState<Selection | null>(null);
  const [inlineEdit, setInlineEdit] = useState<InlineEdit | null>(null);
  const edit = useTextEdit(doc, parseGanttDiagram);
  const layout = useMemo(() => computeGanttLayout(diagram), [diagram]);
  const step = getStep(diagram);

  /** Pressing a bar's grip selects its task. */
  const setSelection = useCallback((next: Selection | null) => {
    setSelectionState(next?.type === "task-end" ? { type: "task", id: next.id.slice(GRIP_PREFIX.length) } : next);
  }, []);

  useEffect(() => {
    if (!selection) return;
    const exists = selection.type === "task" ? !!findTask(diagram, selection.id) : !!findSection(diagram, selection.id);
    if (!exists) setSelectionState(null);
  }, [diagram, selection]);

  /** Refuse date edits when the date format cannot be written. */
  const checkDatesEditable = useCallback((): boolean => {
    if (diagram.dateFormat) return true;
    showToast("The dates cannot be changed here: this editor cannot read the chart's dateFormat.");
    return false;
  }, [diagram, showToast]);

  /* -------------------------------------------------------------- */
  /* Dragging                                                        */
  /* -------------------------------------------------------------- */

  /** The times a dragged bar (`t<n>`) or bar end (`end:t<n>`) has at a drag position, snapped to the date format. */
  const getDragTimes = useCallback(
    (id: string, x: number): GanttOverride | null => {
      const grip = id.startsWith(GRIP_PREFIX);
      const key = grip ? id.slice(GRIP_PREFIX.length) : id;
      const task = findTask(diagram, key);
      if (!task || task.startTime === null || task.endTime === null) return null;
      const end = task.renderEndTime ?? task.endTime;
      if (grip) return { key, start: task.startTime, end: Math.max(task.startTime + step, snapTime(getTime(layout.scale, x + GRIP_WIDTH / 2), step)) };
      const milestone = task.tags.includes("milestone");
      const length = end - task.startTime;
      const at = getTime(layout.scale, milestone ? x + BAR_HEIGHT / 2 : x) - (milestone ? length / 2 : 0);
      const start = snapTime(at, step);
      return { key, start, end: start + length };
    },
    [diagram, layout, step],
  );

  // While dragging, lay out with the bar at the pointer, on the scale from before the drag.
  const dragCache = useRef<{ id: string; x: number; layout: GanttLayout } | null>(null);
  const getLayout = useCallback(
    (override: { id: string; pos: Point } | null): GanttLayout => {
      if (!override) return layout;
      const cached = dragCache.current;
      if (cached && cached.id === override.id && cached.x === override.pos.x) return cached.layout;
      const times = getDragTimes(override.id, override.pos.x);
      const next = times ? computeGanttLayout(diagram, { scale: layout.scale, override: times }) : layout;
      dragCache.current = { id: override.id, x: override.pos.x, layout: next };
      return next;
    },
    [diagram, layout, getDragTimes],
  );

  const onMove = useCallback(
    (id: string, pos: Point) => {
      const times = getDragTimes(id, pos.x);
      if (!times || !checkDatesEditable()) return;
      const task = findTask(diagram, times.key)!;
      if (id.startsWith(GRIP_PREFIX)) {
        edit((t, d) => setTaskEnd(t, d, findTask(d, times.key)!, times.end));
        return;
      }
      if (times.start === task.startTime) return;
      edit((t, d) => moveTaskStart(t, d, findTask(d, times.key)!, times.start));
      if (task.start.type !== "date") {
        const before = task.start.type === "after" ? `after ${task.start.ids.join(" and ")}` : "after the task above";
        showToast(`${task.name} now starts on ${formatDate(times.start, diagram.dateFormat!)} instead of ${before}.`);
      }
    },
    [diagram, edit, getDragTimes, checkDatesEditable, showToast],
  );

  /* -------------------------------------------------------------- */
  /* Edits                                                           */
  /* -------------------------------------------------------------- */

  /** Select a new task (found by its unique name) and edit its name in place. */
  const selectNewTask = useCallback(
    (next: GanttDiagram, name: string) => {
      const created = next.tasks.find((t) => t.name === name);
      if (!created) return;
      setSelectionState({ type: "task", id: created.key });
      setInlineEdit({ kind: "task", id: created.key });
      props.showDiagram();
    },
    [props],
  );

  /**
   * Add a task after the selected task (or at the end of the selected section,
   * or of the last section). It follows the task above it; the first task of
   * a chart starts today.
   */
  const addTaskNear = useCallback(
    (sectionKey?: string | null) => {
      if (!checkDatesEditable()) return;
      const name = createUniqueTaskName(diagram);
      const selectedTask = selection?.type === "task" && sectionKey === undefined ? findTask(diagram, selection.id) : undefined;
      const section = sectionKey !== undefined ? sectionKey : selectedTask ? selectedTask.section : selection?.type === "section" ? selection.id : (diagram.sections.at(-1)?.key ?? null);
      const sectionSpan = section ? findSection(diagram, section)!.span : null;
      // Is there a task above the new one in the text?
      const hasTaskAbove = !!selectedTask || diagram.tasks.some((t) => t.section === section) || (sectionSpan !== null && diagram.tasks.some((t) => t.span.from < sectionSpan.from));
      const data: TaskData = {
        tags: [],
        taskId: null,
        start: hasTaskAbove ? { type: "previous" } : { type: "date", text: formatDate(diagram.tasks.find((t) => t.startTime !== null)?.startTime ?? getToday(), diagram.dateFormat!) },
        end: createDefaultEnd(step),
      };
      const next = edit((t, d) => addTask(t, d, { name, section, after: selectedTask?.key ?? null, data }));
      selectNewTask(next, name);
    },
    [diagram, selection, step, edit, selectNewTask, checkDatesEditable],
  );

  /** A new task at a point of the chart: in the row's section, starting at the date there. */
  const addTaskAt = useCallback(
    (at: Point) => {
      if (!checkDatesEditable()) return;
      const row = findRow(layout, at.y);
      const name = createUniqueTaskName(diagram);
      const hasDates = diagram.tasks.some((t) => t.startTime !== null);
      const start = hasDates ? snapTime(getTime(layout.scale, at.x), step) : getToday();
      const section = row ? row.section : at.y < layout.rowsTop ? (diagram.sections[0]?.key ?? null) : (diagram.sections.at(-1)?.key ?? null);
      const data: TaskData = { tags: [], taskId: null, start: { type: "date", text: formatDate(start, diagram.dateFormat!) }, end: createDefaultEnd(step) };
      const next = edit((t, d) => addTask(t, d, { name, section, after: row?.task ?? null, data }));
      selectNewTask(next, name);
    },
    [diagram, layout, step, edit, selectNewTask, checkDatesEditable],
  );

  const addNewSection = useCallback(() => {
    const taken = new Set(diagram.sections.map((s) => s.name));
    let name = "New section";
    for (let i = 2; taken.has(name); i++) name = `New section ${i}`;
    const next = edit((t, d) => addSection(t, d, name));
    const created = next.sections.find((s) => s.name === name);
    if (created) {
      setSelectionState({ type: "section", id: created.key });
      setInlineEdit({ kind: "section", id: created.key });
    }
    props.showDiagram();
  }, [diagram, edit, props]);

  const connect = useCallback(
    (fromKey: string, toKey: string | null, at: Point) => {
      const from = findTask(diagram, fromKey);
      if (!from) return;
      if (toKey) {
        const to = findTask(diagram, toKey)!;
        if (checkDependsOn(diagram, from, to)) {
          showToast(`${from.name} already depends on ${to.name}, so ${to.name} cannot start after it.`);
          return;
        }
        edit((t, d) => addDependency(t, d, findTask(d, fromKey)!, findTask(d, toKey)!));
        setSelectionState({ type: "task", id: toKey });
        showToast(`${to.name} now starts after ${from.name}.`);
        return;
      }
      // Dropped on empty space: a new task after this one, in the section under the pointer.
      const row = findRow(layout, at.y);
      const section = row && row.section !== from.section ? row.section : from.section;
      const name = createUniqueTaskName(diagram);
      const next = edit((t, d) => {
        const source = findTask(d, fromKey)!;
        let text = t;
        let parsed = d;
        let id = source.taskId;
        if (!id || findTaskById(d, id) !== source) {
          id = createUniqueTaskId(d, source.name);
          text = updateTask(t, d, source, { taskId: id });
          parsed = parseGanttDiagram(text);
        }
        const data: TaskData = { tags: [], taskId: null, start: { type: "after", ids: [id] }, end: createDefaultEnd(step) };
        return addTask(text, parsed, { name, section, after: section === source.section ? fromKey : null, data });
      });
      selectNewTask(next, name);
    },
    [diagram, layout, step, edit, showToast, selectNewTask],
  );

  const deleteSelection = useCallback((): boolean => {
    if (!selection) return false;
    if (selection.type === "task") edit((t, d) => deleteTasks(t, d, [findTask(d, selection.id)!]));
    else edit((t, d) => deleteSection(t, d, findSection(d, selection.id)!));
    setSelectionState(null);
    canvasRef.current?.focus();
    return true;
  }, [selection, edit, canvasRef]);

  /** Move a task one statement up or down, keeping it selected. */
  const moveTaskBy = useCallback(
    (key: string, direction: -1 | 1) => {
      const task = findTask(diagram, key);
      if (!task) return;
      // Past another task it swaps places with it; past a section line it keeps its place in the task list.
      const statements = [...diagram.tasks.map((t) => t.span.from), ...diagram.sections.map((x) => x.span.from)].sort((a, b) => a - b);
      const neighbor = statements[statements.indexOf(task.span.from) + direction];
      const passesTask = diagram.tasks.some((t) => t.span.from === neighbor);
      const next = edit((t, d) => moveTask(t, d, findTask(d, key)!, direction));
      const moved = next.tasks[diagram.tasks.indexOf(task) + (passesTask ? direction : 0)];
      if (moved) setSelectionState({ type: "task", id: moved.key });
    },
    [diagram, edit],
  );

  /** Shift a task by whole steps (arrow keys). */
  const shiftTask = useCallback(
    (key: string, steps: number) => {
      const task = findTask(diagram, key);
      if (!task || task.startTime === null || !checkDatesEditable()) return;
      edit((t, d) => moveTaskStart(t, d, findTask(d, key)!, task.startTime! + steps * step));
    },
    [diagram, step, edit, checkDatesEditable],
  );

  const renameSelected = useCallback(
    (type: string, key: string, value: string): boolean => {
      const name = value.trim();
      if (!checkValidName(name)) {
        if (name) showToast(NAME_RULE);
        return false;
      }
      if (type === "task") {
        if (findTask(diagram, key)?.name !== name) edit((t, d) => renameTask(t, findTask(d, key)!, name));
      } else if (findSection(diagram, key)?.name !== name) {
        edit((t, d) => renameSection(t, findSection(d, key)!, name));
      }
      return true;
    },
    [diagram, edit, showToast],
  );

  /* -------------------------------------------------------------- */
  /* Inspector edits                                                 */
  /* -------------------------------------------------------------- */

  /** Check `after`/`until` ids: they exist, and do not lead back to the task. */
  const checkReferences = useCallback(
    (task: GanttTask, ids: string[]): boolean => {
      for (const id of ids) {
        const other = findTaskById(diagram, id);
        if (!other) {
          showToast(`There is no task with the id ${id}.`);
          return false;
        }
        if (other === task || checkDependsOn(diagram, other, task)) {
          showToast(`${other.name} depends on ${task.name}, so ${task.name} cannot depend on it.`);
          return false;
        }
      }
      return true;
    },
    [diagram, showToast],
  );

  const checkDate = useCallback(
    (text: string): boolean => {
      if (!checkDatesEditable()) return false;
      if (parseDate(text, diagram.dateFormat!) !== null) return true;
      showToast(`“${text}” is not a date in the format ${diagram.dateFormat!.source}.`);
      return false;
    },
    [diagram, showToast, checkDatesEditable],
  );

  const setStart = useCallback(
    (task: GanttTask, value: string): boolean => {
      const text = value.trim();
      if (!text) {
        if (task.taskId) {
          showToast("A task with an id needs a start: Mermaid reads two items as start and end. Remove the id first.");
          return false;
        }
        if (diagram.tasks.indexOf(task) === 0) {
          showToast("The first task needs a start date.");
          return false;
        }
        edit((t, d) => updateTask(t, d, findTask(d, task.key)!, { start: { type: "previous" } }));
        return true;
      }
      const start = readTaskStart(text);
      if (start.type === "after" ? !checkReferences(task, start.ids) : !checkDate(text)) return false;
      edit((t, d) => updateTask(t, d, findTask(d, task.key)!, { start }));
      return true;
    },
    [diagram, edit, showToast, checkReferences, checkDate],
  );

  const setEnd = useCallback(
    (task: GanttTask, value: string): boolean => {
      const text = value.trim();
      if (!text) {
        showToast("A task needs an end date or a duration such as 3d.");
        return false;
      }
      const end = readTaskEnd(text);
      if (end.type === "until" ? !checkReferences(task, end.ids) : end.type === "date" && !checkDate(text)) return false;
      edit((t, d) => updateTask(t, d, findTask(d, task.key)!, { end }));
      return true;
    },
    [edit, showToast, checkReferences, checkDate],
  );

  const setId = useCallback(
    (task: GanttTask, value: string): boolean => {
      const id = value.trim();
      if (id === (task.taskId ?? "")) return true;
      if (!id) {
        const users = diagram.tasks.filter((t) => listReferencedIds(t).includes(task.taskId!));
        if (users.length) {
          showToast(`${users.map((t) => t.name).join(", ")} ${users.length === 1 ? "refers" : "refer"} to this id. Change ${users.length === 1 ? "that task" : "them"} first.`);
          return false;
        }
        edit((t, d) => updateTask(t, d, findTask(d, task.key)!, { taskId: null }));
        return true;
      }
      if (!checkValidTaskId(id)) {
        showToast("An id is a word of letters, digits, _ and -, starting with a letter, and not a tag or a duration.");
        return false;
      }
      if (findTaskById(diagram, id)) {
        showToast(`The id ${id} is taken.`);
        return false;
      }
      if (!checkDatesEditable()) return false;
      edit((t, d) => updateTask(t, d, findTask(d, task.key)!, { taskId: id }));
      return true;
    },
    [diagram, edit, showToast, checkDatesEditable],
  );

  /* -------------------------------------------------------------- */
  /* In-place editing                                                */
  /* -------------------------------------------------------------- */

  const getInlineValue = useCallback(
    (target: InlineEdit): string => (target.kind === "task" ? findTask(diagram, target.id)?.name : findSection(diagram, target.id)?.name) ?? "",
    [diagram],
  );

  const commitInline = useCallback(
    (target: InlineEdit, value: string) => {
      setInlineEdit(null);
      renameSelected(target.kind, target.id, value);
      requestAnimationFrame(() => canvasRef.current?.focus());
    },
    [renameSelected, canvasRef],
  );

  const onDoubleClick = useCallback(
    (target: Selection | null, _element: Element, at: Point) => {
      if (!target) return addTaskAt(at);
      const selected = target.type === "task-end" ? { type: "task", id: target.id.slice(GRIP_PREFIX.length) } : target;
      setSelectionState(selected);
      setInlineEdit({ kind: selected.type, id: selected.id });
    },
    [addTaskAt],
  );

  /* -------------------------------------------------------------- */
  /* Keyboard                                                        */
  /* -------------------------------------------------------------- */

  useImperativeHandle(ref, () => ({
    addShape: () => addTaskNear(),
    editSelection: () => {
      if (!selection) return false;
      setInlineEdit({ kind: selection.type, id: selection.id });
      return true;
    },
    deleteSelection,
    moveSelection: (dx, dy) => {
      if (selection?.type !== "task") return false;
      if (dy) moveTaskBy(selection.id, dy < 0 ? -1 : 1);
      // Shift moves farther: a week, or six of a smaller unit.
      else if (dx) shiftTask(selection.id, Math.sign(dx) * (Math.abs(dx) > 8 ? (step >= DAY ? 7 : 6) : 1));
      return true;
    },
    arrange: () => showToast("Gantt charts are laid out from the dates in the text: drag a bar to move it, or its right end to change its length."),
    clearSelection: () => {
      setInlineEdit(null);
      setSelectionState(null);
    },
  }));

  /* -------------------------------------------------------------- */
  /* Canvas                                                          */
  /* -------------------------------------------------------------- */

  const mode = useMemo<CanvasMode>(
    () => ({
      ariaLabel: "Gantt chart. Double-click to add a task; drag a bar to move it, its right end to change its length, and the handle of a selected task onto another task to let that one start after it.",
      emptyHint: (
        <>
          <p>No tasks yet.</p>
          <p>
            Double-click here to add a task, or write <code>Design :2024-01-01, 5d</code> in the text.
          </p>
        </>
      ),
      isEmpty: diagram.tasks.length === 0 && diagram.sections.length === 0,
      computeRects: (override) => getLayout(override).rects,
      renderDrawing: (_rects, sel, override) => <GanttSvg layout={getLayout(override)} title={diagram.title} topAxis={diagram.topAxis} selection={sel} />,
      findTarget: (element) => findDataTarget(element, TARGETS),
      checkDraggable: (target) => {
        if (target.type === "section") return false;
        const key = target.type === "task-end" ? target.id.slice(GRIP_PREFIX.length) : target.id;
        return !!layout.tasks.find((t) => t.task.key === key)?.bar;
      },
      constrainDrag: (id, pos, origin) => {
        const times = getDragTimes(id, pos.x);
        if (!times) return origin;
        if (id.startsWith(GRIP_PREFIX)) return { x: getX(layout.scale, times.end) - GRIP_WIDTH / 2, y: origin.y };
        const task = findTask(diagram, times.key)!;
        const milestone = task.tags.includes("milestone");
        const x = milestone ? getX(layout.scale, times.start + (times.end - times.start) / 2) - BAR_HEIGHT / 2 : getX(layout.scale, times.start);
        return { x, y: origin.y };
      },
      getHandle: (sel) => {
        if (sel.type !== "task") return null;
        const t = layout.tasks.find((x) => x.task.key === sel.id);
        if (!t?.bar) return null;
        const right = Math.max(t.bar.x + t.bar.width, t.label.inside ? 0 : t.labelRect.x + t.labelRect.width);
        return { id: sel.id, x: right + 16, y: t.bar.y + t.bar.height / 2, title: "Drag onto another task to let it start after this one, or to empty space for a new task after it" };
      },
      findDropTarget: (at, from) => {
        const row = findRow(layout, at.y);
        if (row?.task === from) return undefined;
        return row?.task ?? null;
      },
      getInlineGeometry: (e) => {
        if (e.kind === "section") {
          const s = layout.sections.find((x) => x.section.key === e.id);
          return s ? { x: s.labelRect.x, y: s.labelRect.y, width: Math.max(s.labelRect.width + 24, 140), height: 20, fontSize: 13, label: "Section name", className: "is-title" } : null;
        }
        const t = layout.tasks.find((x) => x.task.key === e.id);
        if (!t) return null;
        if (t.label.inside && t.bar) return { x: t.bar.x, y: t.bar.y, width: Math.max(t.bar.width, 160), height: t.bar.height, fontSize: 13, label: "Task name" };
        return { x: t.labelRect.x, y: t.y + 5, width: Math.max(t.labelRect.width + 24, 160), height: 22, fontSize: 13, label: "Task name" };
      },
    }),
    [diagram, layout, getLayout, getDragTimes],
  );

  /* -------------------------------------------------------------- */
  /* Inspectors                                                      */
  /* -------------------------------------------------------------- */

  const selectedTask = selection?.type === "task" ? findTask(diagram, selection.id) : undefined;
  const selectedSection = selection?.type === "section" ? findSection(diagram, selection.id) : undefined;
  const close = (): void => setSelectionState(null);

  return (
    <>
      <DiagramCanvas
        ref={canvasRef}
        mode={mode}
        selection={selection}
        viewport={props.viewport}
        inlineEdit={inlineEdit}
        onViewportChange={props.onViewportChange}
        onSelect={setSelection}
        onMove={onMove}
        onDoubleClick={onDoubleClick}
        onConnect={connect}
        onInlineEditChange={setInlineEdit}
        onInlineCommit={commitInline}
        getInlineValue={getInlineValue}
      />
      <div className="canvas-tools" role="toolbar" aria-label="Diagram tools">
        <button type="button" className="btn" onClick={() => addTaskNear()} title="Add a task (N)">
          <IconTask /> <span className="label">Task</span>
        </button>
        <button type="button" className="btn" onClick={addNewSection} title="Add a section">
          <IconSection /> <span className="label">Section</span>
        </button>
        <button
          type="button"
          className="btn"
          aria-pressed={diagram.days.weekends}
          onClick={() => edit((t, d) => toggleExcludeWeekends(t, d))}
          title="Skip weekends in durations (excludes weekends)"
        >
          <IconWeekend /> <span className="label">Skip weekends</span>
        </button>
      </div>
      {selectedTask && (
        <TaskInspector
          key={selectedTask.key}
          task={selectedTask}
          diagram={diagram}
          onRename={(value) => renameSelected("task", selectedTask.key, value)}
          onSetId={(value) => setId(selectedTask, value)}
          onSetStart={(value) => setStart(selectedTask, value)}
          onSetEnd={(value) => setEnd(selectedTask, value)}
          onSetTags={(tags) => edit((t, d) => updateTask(t, d, findTask(d, selectedTask.key)!, { tags }))}
          onSetSection={(section) => {
            if (!checkDatesEditable()) return;
            const name = selectedTask.name;
            const next = edit((t, d) => moveTaskToSection(t, d, findTask(d, selectedTask.key)!, section));
            const moved = next.tasks.find((t) => t.name === name && t.section === section);
            if (moved) setSelectionState({ type: "task", id: moved.key });
          }}
          onMove={(direction) => moveTaskBy(selectedTask.key, direction)}
          onSelectTask={(key) => setSelectionState({ type: "task", id: key })}
          onShowInText={() => showInText(selectedTask.span.from, selectedTask.span.to)}
          onDelete={deleteSelection}
          onClose={close}
        />
      )}
      {selectedSection && (
        <SectionInspector
          key={selectedSection.key}
          section={selectedSection}
          taskCount={diagram.tasks.filter((t) => t.section === selectedSection.key).length}
          onRename={(value) => renameSelected("section", selectedSection.key, value)}
          onAddTask={() => addTaskNear(selectedSection.key)}
          onShowInText={() => showInText(selectedSection.span.from, selectedSection.span.to)}
          onDelete={deleteSelection}
          onClose={close}
        />
      )}
    </>
  );
});
