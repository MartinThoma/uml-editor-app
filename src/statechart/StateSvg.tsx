/**
 * Drawing of a state diagram: composite frames, transitions, notes and the
 * states with their pseudo-states (start, end, choice, fork, join). Colors are
 * `--uml-*` variables and `data-ui` marks what the export drops, as in the
 * class drawing.
 */
import { memo } from "react";
import { EndDecoration, LABEL_STYLE, NoteShape } from "../canvas/DiagramSvg";
import type { Selection } from "../canvas/DiagramCanvas";
import { computeNoteConnector, computeRelationGeometry } from "../layout/edges";
import type { Rect } from "../layout/layout";
import { DIAGRAM_FONT_FAMILY, type NoteBox } from "../layout/metrics";
import type { Relation } from "../uml/model";
import { clipToShape, FRAME_HEADER, type StateBox, type StateShapeBox } from "./layout";
import { getCompositeTitle, type StateDiagram, type StateNode } from "./model";

const STROKE = "var(--uml-stroke)";
/** Baseline of a state's title and the line under it. */
export const STATE_TITLE_BASELINE = 24;
export const STATE_DIVIDER = 36;
export const STATE_LINE_HEIGHT = 18;

function SelectionOutline({ rect, radius }: { rect: Rect; radius: number }) {
  return <rect data-ui="" x={rect.x - 3} y={rect.y - 3} width={rect.width + 6} height={rect.height + 6} rx={radius} style={{ fill: "none", stroke: "var(--accent)", strokeWidth: 2 }} />;
}

/** Transitions as relations with an open arrow at the target, so the class edge geometry applies. */
export function createTransitionRelations(diagram: StateDiagram): Relation[] {
  return diagram.transitions.map((t) => ({
    id: t.id,
    from: t.from,
    to: t.to,
    fromEnd: "none",
    toEnd: "arrow",
    dashed: false,
    fromSpan: t.fromSpan,
    toSpan: t.toSpan,
    fromCardinality: null,
    toCardinality: null,
    label: t.label,
    span: t.span,
  }));
}

function getStateName(node: StateNode | undefined, box: StateBox): string {
  if (box.kind === "start") return "Start";
  if (box.kind === "end") return "End";
  if (box.kind === "choice" || box.kind === "fork" || box.kind === "join") return `${box.kind[0].toUpperCase()}${box.kind.slice(1)} ${node?.name ?? ""}`.trim();
  return `State ${box.title}`;
}

function StateShape({ box, node, rect, selected }: { box: StateBox; node: StateNode | undefined; rect: Rect; selected: boolean }) {
  const { x, y, width, height } = rect;
  const cx = x + width / 2;
  const cy = y + height / 2;
  let shape;
  let radius = 8;
  switch (box.kind) {
    case "start":
      shape = <circle cx={cx} cy={cy} r={width / 2} style={{ fill: STROKE }} />;
      radius = width / 2 + 3;
      break;
    case "end":
      shape = (
        <>
          <circle cx={cx} cy={cy} r={width / 2} style={{ fill: "var(--uml-box)", stroke: STROKE, strokeWidth: 1.4 }} />
          <circle cx={cx} cy={cy} r={width / 2 - 5} style={{ fill: STROKE }} />
        </>
      );
      radius = width / 2 + 3;
      break;
    case "choice":
      shape = <polygon points={`${cx},${y} ${x + width},${cy} ${cx},${y + height} ${x},${cy}`} style={{ fill: "var(--uml-box)", stroke: STROKE, strokeWidth: 1.3, strokeLinejoin: "round" }} />;
      radius = 4;
      break;
    case "fork":
    case "join":
      shape = <rect x={x} y={y} width={width} height={height} rx={2} style={{ fill: STROKE }} />;
      radius = 4;
      break;
    case "composite":
      // An empty composite: a frame with its title and room for states.
      shape = (
        <>
          <rect x={x} y={y} width={width} height={height} rx={10} style={{ fill: "var(--uml-box)", stroke: STROKE, strokeWidth: 1.3 }} />
          <line x1={x} x2={x + width} y1={y + FRAME_HEADER} y2={y + FRAME_HEADER} style={{ stroke: STROKE, strokeWidth: 1 }} />
          <text data-part="title" x={cx} y={y + 21} textAnchor="middle" style={{ fill: "var(--uml-text)", fontSize: 14, fontWeight: 600 }}>
            {box.title}
          </text>
        </>
      );
      radius = 12;
      break;
    default:
      shape = (
        <>
          <rect x={x} y={y} width={width} height={height} rx={10} style={{ fill: "var(--uml-box)", stroke: STROKE, strokeWidth: 1.3 }} />
          <text data-part="title" x={cx} y={y + STATE_TITLE_BASELINE} textAnchor="middle" style={{ fill: "var(--uml-text)", fontSize: 14, fontWeight: 600 }}>
            {box.title}
          </text>
          {box.lines.length > 0 && <line x1={x} x2={x + width} y1={y + STATE_DIVIDER} y2={y + STATE_DIVIDER} style={{ stroke: STROKE, strokeWidth: 1 }} />}
          {box.lines.map((line, i) => (
            <text key={i} data-description-index={i} x={x + 14} y={y + STATE_DIVIDER + 19 + i * STATE_LINE_HEIGHT} style={{ fill: "var(--uml-text)", fontSize: 13 }}>
              {line}
            </text>
          ))}
        </>
      );
      radius = 12;
  }
  return (
    <g data-state-id={box.id} className="uml-state" tabIndex={0} role="button" aria-label={getStateName(node, box)} aria-pressed={selected}>
      {(box.kind === "fork" || box.kind === "join" || box.kind === "start") && <rect data-ui="" x={x - 6} y={y - 6} width={width + 12} height={height + 12} style={{ fill: "transparent" }} />}
      {shape}
      {selected && <SelectionOutline rect={rect} radius={radius} />}
    </g>
  );
}

/** A composite state with children: a frame around them, its title in a header band. */
function FrameShape({ node, rect, selected }: { node: StateNode; rect: Rect; selected: boolean }) {
  const { x, y, width, height } = rect;
  return (
    <g data-state-id={node.key} className="uml-state-frame" tabIndex={0} role="button" aria-label={`Composite state ${getCompositeTitle(node)}`} aria-pressed={selected}>
      <rect x={x} y={y} width={width} height={height} rx={12} style={{ fill: "var(--uml-paper)", fillOpacity: 0.6, stroke: STROKE, strokeWidth: 1.3 }} />
      <path d={`M${x} ${y + FRAME_HEADER} H${x + width}`} style={{ stroke: STROKE, strokeWidth: 1 }} />
      <text data-part="title" x={x + width / 2} y={y + 21} textAnchor="middle" style={{ fill: "var(--uml-text)", fontSize: 14, fontWeight: 600 }}>
        {getCompositeTitle(node)}
      </text>
      {selected && <SelectionOutline rect={rect} radius={14} />}
    </g>
  );
}

interface StateSvgProps {
  diagram: StateDiagram;
  boxes: Map<string, StateShapeBox>;
  rects: Map<string, Rect>;
  selection: Selection | null;
}

export const StateSvg = memo(function StateSvg({ diagram, boxes, rects, selection }: StateSvgProps) {
  const checkSelected = (type: string, id: string): boolean => selection?.type === type && selection.id === id;
  const byKey = new Map(diagram.states.map((s) => [s.key, s]));
  const getDepth = (key: string): number => {
    let depth = 0;
    let parent = byKey.get(key)?.parent ?? null;
    while (parent) {
      depth++;
      parent = byKey.get(parent)?.parent ?? null;
    }
    return depth;
  };
  // Frames from the outside in, so inner frames are drawn on top.
  const frames = diagram.states.filter((s) => !boxes.has(s.key) && rects.has(s.key)).sort((a, b) => getDepth(a.key) - getDepth(b.key));
  const geometry = computeRelationGeometry(createTransitionRelations(diagram), rects, (id, rect, from, toward) => clipToShape(boxes.get(id), rect, from, toward));
  const transitions = new Map(diagram.transitions.map((t) => [t.id, t]));
  const ordered = [...geometry].sort((a, b) => Number(checkSelected("transition", a.id)) - Number(checkSelected("transition", b.id)));
  return (
    <g data-diagram="" style={{ fontFamily: DIAGRAM_FONT_FAMILY }}>
      <g className="uml-frames">
        {frames.map((node) => (
          <FrameShape key={node.key} node={node} rect={rects.get(node.key)!} selected={checkSelected("state", node.key)} />
        ))}
      </g>
      <g className="uml-note-links">
        {diagram.notes.map((note) => {
          const nr = rects.get(note.id);
          const tr = rects.get(note.target);
          const d = nr && tr ? computeNoteConnector(nr, tr) : null;
          return d ? <path key={note.id} d={d} style={{ fill: "none", stroke: "var(--uml-note-stroke)", strokeWidth: 1.2, strokeDasharray: "4 3" }} /> : null;
        })}
      </g>
      <g className="uml-transitions">
        {ordered.map((g) => {
          const t = transitions.get(g.id)!;
          const selected = checkSelected("transition", g.id);
          return (
            <g key={g.id} data-transition-id={g.id} className="uml-relation" tabIndex={0} role="button" aria-label={`Transition from ${t.from} to ${t.to}${t.label ? `: ${t.label}` : ""}`} aria-pressed={selected}>
              <path data-ui="" d={g.path} className="hit" style={{ fill: "none", stroke: "transparent", strokeWidth: 14 }} />
              {selected && <path data-ui="" d={g.path} style={{ fill: "none", stroke: "var(--accent-soft)", strokeWidth: 8, strokeLinecap: "round" }} />}
              <path d={g.path} style={{ fill: "none", stroke: "var(--uml-edge)", strokeWidth: 1.3 }} />
              {g.toShape && <EndDecoration shape={g.toShape} />}
            </g>
          );
        })}
      </g>
      <g className="uml-shapes">
        {[...boxes.values()].map((box) => {
          const rect = rects.get(box.id);
          if (!rect) return null;
          return box.kind === "note" ? (
            <NoteShape key={box.id} box={box as NoteBox} rect={rect} selected={checkSelected("note", box.id)} />
          ) : (
            <StateShape key={box.id} box={box} node={byKey.get(box.id)} rect={rect} selected={checkSelected("state", box.id)} />
          );
        })}
      </g>
      {/* Labels above the shapes, so a state next to a line never hides its label. */}
      <g className="uml-transition-labels">
        {geometry.map((g) => {
          const t = transitions.get(g.id)!;
          if (!g.label || !t.label) return null;
          return (
            <g key={g.id} data-transition-id={g.id}>
              {t.label.split("\n").map((line, i, lines) => (
                <text key={i} data-part="label" x={g.label!.x} y={g.label!.y + 4 + (i - (lines.length - 1) / 2) * 15} textAnchor="middle" style={LABEL_STYLE}>
                  {line}
                </text>
              ))}
            </g>
          );
        })}
      </g>
    </g>
  );
});
