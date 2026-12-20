/**
 * Side panels for the selection in a Gantt chart: task and section. Like the
 * other inspectors, everything the canvas does by pointer is reachable here by
 * keyboard, and the start and end fields take what the text takes.
 */
import { countIncludedDays, DAY, formatDate, HOUR } from "../gantt/dates";
import { formatTaskEnd, formatTaskStart } from "../gantt/edits";
import { findTaskById, listReferencedIds, type GanttDiagram, type GanttSection, type GanttTask, type TaskTag } from "../gantt/model";
import { IconTrash } from "./icons";
import { CommitField, InspectorPanel } from "./Inspector";

type Status = "todo" | "active" | "done";

function getStatus(task: GanttTask): Status {
  if (task.tags.includes("done")) return "done";
  return task.tags.includes("active") ? "active" : "todo";
}

/** Tags with the status replaced. */
function setStatus(tags: TaskTag[], status: Status): TaskTag[] {
  const rest = tags.filter((t) => t !== "active" && t !== "done");
  return status === "todo" ? rest : [status, ...rest];
}

function toggleTag(tags: TaskTag[], tag: TaskTag, on: boolean): TaskTag[] {
  return on ? [...tags.filter((t) => t !== tag), tag] : tags.filter((t) => t !== tag);
}

/** "2024-01-01 to 2024-01-06 · 5 days" (working days when days are excluded). */
function describeDates(task: GanttTask, diagram: GanttDiagram): string {
  if (task.startTime === null || task.endTime === null || !diagram.dateFormat) return "No dates: see the problem in the text.";
  const start = formatDate(task.startTime, diagram.dateFormat);
  if (task.endTime === task.startTime) return `On ${start}`;
  const end = formatDate(task.endTime, diagram.dateFormat);
  const length = task.endTime - task.startTime;
  let size: string;
  if (length >= DAY && diagram.dateFormat.step >= DAY) {
    const days = Math.round(countIncludedDays(task.startTime, task.endTime, diagram.days) * 10) / 10;
    size = `${days} ${diagram.days.weekends || diagram.days.weekdays.size || diagram.days.dates.size ? "working day" : "day"}${days === 1 ? "" : "s"}`;
  } else {
    const hours = Math.round((length / HOUR) * 100) / 100;
    size = `${hours} hour${hours === 1 ? "" : "s"}`;
  }
  return `${start} to ${end} · ${size}`;
}

function ActionButtons({ onShowInText, onDelete }: { onShowInText: () => void; onDelete: () => void }) {
  return (
    <>
      <button type="button" className="btn" onClick={onShowInText}>
        Show in text
      </button>
      <button type="button" className="btn danger" onClick={onDelete}>
        <IconTrash /> Delete
      </button>
    </>
  );
}

export interface TaskInspectorProps {
  task: GanttTask;
  diagram: GanttDiagram;
  /** Each returns false to reject the value (the field resets). */
  onRename: (name: string) => boolean;
  onSetId: (id: string) => boolean;
  onSetStart: (start: string) => boolean;
  onSetEnd: (end: string) => boolean;
  onSetTags: (tags: TaskTag[]) => void;
  onSetSection: (section: string | null) => void;
  onMove: (direction: -1 | 1) => void;
  onSelectTask: (key: string) => void;
  onShowInText: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function TaskInspector(props: TaskInspectorProps) {
  const { task, diagram } = props;
  const milestone = task.tags.includes("milestone");
  const noun = milestone ? "Milestone" : "Task";
  const index = diagram.tasks.indexOf(task);
  const followers = diagram.tasks.filter((t) => !!task.taskId && listReferencedIds(t).includes(task.taskId));
  const status = getStatus(task);
  const startHint =
    task.start.type === "previous" ? "Empty: starts when the task above ends." : task.start.type === "after" ? "Starts when the latest of these tasks ends." : `A date (${diagram.dateFormat?.source ?? "dateFormat"}) or after <task id>.`;
  return (
    <InspectorPanel eyebrow={noun} label={`${noun} ${task.name}`} onClose={props.onClose} actions={<ActionButtons onShowInText={props.onShowInText} onDelete={props.onDelete} />}>
      <CommitField value={task.name} label={`${noun} name`} className="name-field" onCommit={props.onRename} />
      <p className="hint">{describeDates(task, diagram)}</p>
      <div className="segmented" role="radiogroup" aria-label="Status">
        {(
          [
            ["todo", "To do"],
            ["active", "Active"],
            ["done", "Done"],
          ] as const
        ).map(([value, label]) => (
          <button key={value} type="button" role="radio" aria-checked={status === value} className={status === value ? "is-on" : ""} onClick={() => props.onSetTags(setStatus(task.tags, value))}>
            {label}
          </button>
        ))}
      </div>
      <label className="check-label">
        <input type="checkbox" checked={task.tags.includes("crit")} onChange={(e) => props.onSetTags(toggleTag(task.tags, "crit", e.target.checked))} /> Critical
      </label>
      <label className="check-label">
        <input type="checkbox" checked={milestone} onChange={(e) => props.onSetTags(toggleTag(task.tags, "milestone", e.target.checked))} /> Milestone (a point in time)
      </label>
      <div className="two-col">
        <label className="field-label">
          Start
          <CommitField value={formatTaskStart(task.start)} label="Start" placeholder="after the task above" mono onCommit={props.onSetStart} />
        </label>
        <label className="field-label">
          End or duration
          <CommitField value={formatTaskEnd(task.end)} label="End or duration" placeholder="e.g. 5d" mono onCommit={props.onSetEnd} />
        </label>
      </div>
      <p className="hint">{startHint} Durations: 3d, 2w, 4h, 1M; or a date, or until &lt;task id&gt;.</p>
      <label className="field-label">
        Id
        <CommitField value={task.taskId ?? ""} label="Task id" placeholder="none (needed for after)" mono onCommit={props.onSetId} />
      </label>
      <label className="field-label">
        Section
        <select className="field" value={task.section ?? ""} aria-label="Section" onChange={(e) => props.onSetSection(e.target.value || null)}>
          {(diagram.sections.length === 0 || diagram.tasks.some((t) => t.section === null)) && <option value="">(no section)</option>}
          {diagram.sections.map((s) => (
            <option key={s.key} value={s.key}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <div className="button-row">
        <button type="button" className="btn" disabled={index === 0} onClick={() => props.onMove(-1)} title="Move up (↑)">
          ↑ Move up
        </button>
        <button type="button" className="btn" disabled={index === diagram.tasks.length - 1 && !diagram.sections.some((s) => s.span.from > task.span.from)} onClick={() => props.onMove(1)} title="Move down (↓)">
          ↓ Move down
        </button>
      </div>
      {task.start.type === "after" && (
        <p className="hint">
          After:{" "}
          {task.start.ids.map((id, i) => {
            const other = findTaskById(diagram, id);
            return (
              <span key={id}>
                {i > 0 && ", "}
                {other ? (
                  <button type="button" className="link-btn" onClick={() => props.onSelectTask(other.key)}>
                    {other.name}
                  </button>
                ) : (
                  id
                )}
              </span>
            );
          })}
        </p>
      )}
      <p className="hint">
        {followers.length
          ? `${followers.length} task${followers.length === 1 ? " refers" : "s refer"} to this one; deleting it keeps ${followers.length === 1 ? "that task" : "them"} on ${followers.length === 1 ? "its" : "their"} dates.`
          : "Drag the round handle onto another task to let it start after this one."}
      </p>
    </InspectorPanel>
  );
}

export interface SectionInspectorProps {
  section: GanttSection;
  taskCount: number;
  onRename: (name: string) => boolean;
  onAddTask: () => void;
  onShowInText: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function SectionInspector(props: SectionInspectorProps) {
  const { section, taskCount } = props;
  return (
    <InspectorPanel
      eyebrow="Section"
      label={`Section ${section.name}`}
      onClose={props.onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={props.onAddTask}>
            Add task
          </button>
          <ActionButtons onShowInText={props.onShowInText} onDelete={props.onDelete} />
        </>
      }
    >
      <CommitField value={section.name} label="Section name" className="name-field" onCommit={props.onRename} />
      <p className="hint">
        {taskCount === 0 ? "No tasks yet." : `${taskCount} task${taskCount === 1 ? "" : "s"}. Deleting the section deletes ${taskCount === 1 ? "it" : "them"} too (Undo brings them back).`}
      </p>
    </InspectorPanel>
  );
}
