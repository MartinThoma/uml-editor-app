/**
 * Drawing of a Gantt chart from its layout: section bands and names, grid,
 * excluded days, task bars and milestones, vertical markers and the time axis.
 * As in the other drawings, colors are `--uml-*` variables and `data-ui`
 * marks what the export drops.
 */
import { memo } from "react";
import type { Selection } from "../canvas/DiagramCanvas";
import type { Rect } from "../layout/layout";
import { DIAGRAM_FONT_FAMILY } from "../layout/metrics";
import { getGripKey, GUTTER_PAD, type GanttLayout, type TaskLayout } from "./layout";
import type { TaskTag } from "./model";

function SelectionOutline({ rect, radius = 5 }: { rect: Rect; radius?: number }) {
  return <rect data-ui="" x={rect.x - 3} y={rect.y - 3} width={rect.width + 6} height={rect.height + 6} rx={radius} style={{ fill: "none", stroke: "var(--accent)", strokeWidth: 2 }} />;
}

/** Fill and outline of a bar: done is gray, active stronger, critical red. */
function getTaskColors(tags: TaskTag[], milestone: boolean): { fill: string; stroke: string } {
  const crit = tags.includes("crit");
  const done = tags.includes("done");
  const stroke = crit ? "var(--uml-crit-stroke)" : done ? "var(--uml-muted)" : "var(--uml-task-stroke)";
  if (milestone) return { fill: stroke, stroke };
  const fill = done ? "var(--uml-task-done)" : tags.includes("active") ? "var(--uml-task-active)" : crit ? "var(--uml-crit)" : "var(--uml-task)";
  return { fill, stroke };
}

function TaskShape({ layout, selected }: { layout: TaskLayout; selected: boolean }) {
  const { task, bar, milestone, label, labelRect } = layout;
  const { fill, stroke } = getTaskColors(task.tags, milestone);
  const noun = milestone ? "Milestone" : "Task";
  return (
    <g data-task-id={task.key} className="gantt-task" tabIndex={0} role="button" aria-label={`${noun} ${task.name}`} aria-pressed={selected}>
      {bar && milestone && (
        <polygon
          points={`${bar.x + bar.width / 2},${bar.y} ${bar.x + bar.width},${bar.y + bar.height / 2} ${bar.x + bar.width / 2},${bar.y + bar.height} ${bar.x},${bar.y + bar.height / 2}`}
          style={{ fill, stroke, strokeWidth: 1.2, strokeLinejoin: "round" }}
        />
      )}
      {bar && !milestone && <rect x={bar.x} y={bar.y} width={bar.width} height={bar.height} rx={3} style={{ fill, stroke, strokeWidth: 1.2 }} />}
      {/* The label outside a bar is a hit target too. */}
      {!label.inside && <rect data-ui="" x={labelRect.x} y={labelRect.y} width={labelRect.width} height={labelRect.height} style={{ fill: "transparent" }} />}
      <text
        data-part="name"
        x={label.x}
        y={label.y}
        textAnchor={label.anchor}
        style={{ fill: bar ? "var(--uml-text)" : "var(--uml-muted)", fontSize: 13, fontStyle: bar ? undefined : "italic" }}
      >
        {bar ? task.name : `${task.name} (no dates)`}
      </text>
      {bar && !milestone && <rect data-ui="" data-task-end={getGripKey(task.key)} className="gantt-grip" x={bar.x + bar.width - 5} y={bar.y} width={10} height={bar.height} style={{ fill: "transparent" }} />}
      {selected && bar && !milestone && <line data-ui="" x1={bar.x + bar.width - 3} x2={bar.x + bar.width - 3} y1={bar.y + 5} y2={bar.y + bar.height - 5} style={{ stroke: "var(--accent)", strokeWidth: 2, strokeLinecap: "round" }} />}
      {selected && <SelectionOutline rect={bar ?? labelRect} radius={milestone ? 3 : 5} />}
    </g>
  );
}

interface GanttSvgProps {
  layout: GanttLayout;
  title: string | null;
  topAxis: boolean;
  selection: Selection | null;
}

export const GanttSvg = memo(function GanttSvg({ layout, title, topAxis, selection }: GanttSvgProps) {
  const { scale, right, rowsTop, rowsBottom } = layout;
  const checkSelected = (type: string, key: string): boolean => selection?.type === type && selection.id === key;
  const markerLabelY = topAxis ? rowsBottom + 16 : layout.axisLabelY + 16;
  return (
    <g data-diagram="" style={{ fontFamily: DIAGRAM_FONT_FAMILY }}>
      {title && (
        <text x={right / 2} y={rowsTop - (topAxis ? 34 : 18)} textAnchor="middle" style={{ fill: "var(--uml-text)", fontSize: 16, fontWeight: 600 }}>
          {title}
        </text>
      )}
      <g className="gantt-bands">
        {layout.sections
          .filter((s) => s.tinted)
          .map((s) => (
            <rect key={s.section.key} x={0} y={s.y} width={right} height={s.height} style={{ fill: "var(--uml-band)" }} />
          ))}
      </g>
      <g className="gantt-excluded">
        {layout.excluded.map((e) => (
          <rect key={e.x} x={e.x} y={rowsTop} width={e.width} height={rowsBottom - rowsTop} style={{ fill: "var(--uml-excluded)" }} />
        ))}
      </g>
      <g className="gantt-grid">
        {layout.ticks.map((t) => (
          <line key={t.x} x1={t.x} x2={t.x} y1={rowsTop} y2={rowsBottom} style={{ stroke: "var(--uml-grid)", strokeWidth: 1 }} />
        ))}
      </g>
      <g className="gantt-axis">
        <line x1={scale.left} x2={right - GUTTER_PAD} y1={layout.axisY} y2={layout.axisY} style={{ stroke: "var(--uml-stroke)", strokeWidth: 1 }} />
        {layout.ticks.map((t) => (
          <g key={t.x}>
            <line x1={t.x} x2={t.x} y1={layout.axisY} y2={layout.axisY + (topAxis ? -5 : 5)} style={{ stroke: "var(--uml-stroke)", strokeWidth: 1 }} />
            <text x={t.x} y={layout.axisLabelY} textAnchor="middle" style={{ fill: "var(--uml-muted)", fontSize: 11.5 }}>
              {t.label}
            </text>
          </g>
        ))}
      </g>
      <g className="gantt-sections">
        {layout.sections.map((s) => (
          <g key={s.section.key} data-section-id={s.section.key} tabIndex={0} role="button" aria-label={`Section ${s.section.name}`} aria-pressed={checkSelected("section", s.section.key)}>
            <text data-part="name" x={s.labelRect.x} y={s.labelRect.y + 14.5} style={{ fill: "var(--uml-text)", fontSize: 13, fontWeight: 600 }}>
              {s.section.name}
            </text>
            {checkSelected("section", s.section.key) && <SelectionOutline rect={s.labelRect} radius={3} />}
          </g>
        ))}
      </g>
      <g className="gantt-tasks">
        {layout.tasks.map((t) => (
          <TaskShape key={t.task.key} layout={t} selected={checkSelected("task", t.task.key)} />
        ))}
      </g>
      <g className="gantt-markers">
        {layout.markers.map((m) => (
          <g key={m.task.key}>
            <line x1={m.x} x2={m.x} y1={rowsTop} y2={rowsBottom} style={{ stroke: "var(--uml-edge)", strokeWidth: 1.4, strokeDasharray: "5 4" }} />
            <text x={m.x} y={markerLabelY} textAnchor="middle" style={{ fill: "var(--uml-text)", fontSize: 12 }}>
              {m.task.name}
            </text>
          </g>
        ))}
      </g>
    </g>
  );
});

