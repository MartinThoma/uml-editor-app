/**
 * Pure drawing of the diagram: classes, notes and relations. The canvas wraps
 * it with interaction; the SVG export serializes the same elements, dropping
 * everything marked `data-ui`.
 *
 * Colors are CSS variables (`--uml-*`) set in `style`, so the canvas follows
 * the theme; the export swaps them for the light palette.
 */
import { memo } from "react";
import { computeNoteConnector, computeRelationGeometry, type EndShape, type RelationGeometry } from "../layout/edges";
import type { Point, Positions, Rect } from "../layout/layout";
import {
  DIAGRAM_FONT_FAMILY,
  NOTE_FOLD,
  NOTE_LINE,
  NOTE_PAD,
  PAD_X,
  type ClassBox,
  type NoteBox,
  type ShapeBox,
} from "../layout/metrics";
import type { Diagram, Relation } from "../uml/model";

export type Selection = { type: "class"; id: string } | { type: "relation"; id: string } | { type: "note"; id: string };

const STROKE = "var(--uml-stroke)";

/** Rectangles of all placed shapes, with an optional override for the shape being dragged. */
export function createRects(boxes: Map<string, ShapeBox>, positions: Positions, override?: { id: string; pos: Point } | null): Map<string, Rect> {
  const rects = new Map<string, Rect>();
  for (const [id, box] of boxes) {
    const p = override?.id === id ? override.pos : positions[id];
    if (p) rects.set(id, { x: p.x, y: p.y, width: box.width, height: box.height });
  }
  return rects;
}

function formatPoints(points: Point[]): string {
  return points.map((p) => `${Math.round(p.x * 10) / 10},${Math.round(p.y * 10) / 10}`).join(" ");
}

function EndDecoration({ shape }: { shape: EndShape }) {
  switch (shape.kind) {
    case "triangle":
    case "diamond-hollow":
      return <polygon points={formatPoints(shape.points)} style={{ fill: "var(--uml-box)", stroke: "var(--uml-edge)", strokeWidth: 1.3, strokeLinejoin: "round" }} />;
    case "diamond-filled":
      return <polygon points={formatPoints(shape.points)} style={{ fill: "var(--uml-edge)", stroke: "var(--uml-edge)", strokeWidth: 1.3, strokeLinejoin: "round" }} />;
    case "arrow":
      return <polyline points={formatPoints(shape.points)} style={{ fill: "none", stroke: "var(--uml-edge)", strokeWidth: 1.3, strokeLinejoin: "round", strokeLinecap: "round" }} />;
    case "lollipop":
      return <circle cx={shape.points[0].x} cy={shape.points[0].y} r={shape.radius} style={{ fill: "var(--uml-box)", stroke: "var(--uml-edge)", strokeWidth: 1.3 }} />;
    default:
      return null;
  }
}

const LABEL_STYLE = {
  fill: "var(--uml-text)",
  fontSize: 12,
  paintOrder: "stroke",
  stroke: "var(--uml-paper)",
  strokeWidth: 4,
  strokeLinejoin: "round",
} as const;

function RelationShape({ relation, geometry, selected }: { relation: Relation; geometry: RelationGeometry; selected: boolean }) {
  return (
    <g data-relation-id={relation.id} className="uml-relation">
      <path data-ui="" d={geometry.path} className="hit" style={{ fill: "none", stroke: "transparent", strokeWidth: 14 }} />
      {selected && <path data-ui="" d={geometry.path} style={{ fill: "none", stroke: "var(--accent-soft)", strokeWidth: 8, strokeLinecap: "round" }} />}
      <path
        d={geometry.path}
        style={{ fill: "none", stroke: "var(--uml-edge)", strokeWidth: 1.3, strokeDasharray: relation.dashed ? "6 4" : undefined }}
      />
      {geometry.fromShape && <EndDecoration shape={geometry.fromShape} />}
      {geometry.toShape && <EndDecoration shape={geometry.toShape} />}
      {geometry.fromCardinality && (
        <text x={geometry.fromCardinality.x} y={geometry.fromCardinality.y + 4} textAnchor="middle" style={LABEL_STYLE}>
          {relation.fromCardinality}
        </text>
      )}
      {geometry.toCardinality && (
        <text x={geometry.toCardinality.x} y={geometry.toCardinality.y + 4} textAnchor="middle" style={LABEL_STYLE}>
          {relation.toCardinality}
        </text>
      )}
      {geometry.label && (
        <text x={geometry.label.x} y={geometry.label.y + 4} textAnchor="middle" style={{ ...LABEL_STYLE, fontStyle: "italic" }}>
          {relation.label}
        </text>
      )}
    </g>
  );
}

function ClassShape({ box, rect, selected }: { box: ClassBox; rect: Rect; selected: boolean }) {
  const { width, height, headerHeight } = box;
  const r = 4;
  const headerPath = `M0 ${headerHeight} V${r} Q0 0 ${r} 0 H${width - r} Q${width} 0 ${width} ${r} V${headerHeight} Z`;
  return (
    <g
      data-class-id={box.id}
      className="uml-class"
      transform={`translate(${rect.x} ${rect.y})`}
      tabIndex={0}
      role="button"
      aria-label={`Class ${box.title}`}
      aria-pressed={selected}
    >
      <rect width={width} height={height} rx={r} style={{ fill: "var(--uml-box)", stroke: "none" }} />
      <path d={headerPath} style={{ fill: "var(--uml-header)" }} />
      {box.sections.map((section, i) => (
        <line key={i} x1={0} x2={width} y1={section.top} y2={section.top} style={{ stroke: STROKE, strokeWidth: 1 }} />
      ))}
      <rect width={width} height={height} rx={r} style={{ fill: "none", stroke: STROKE, strokeWidth: 1.3 }} />
      {box.stereotype && (
        <text x={width / 2} y={box.stereotypeBaseline} textAnchor="middle" style={{ fill: "var(--uml-muted)", fontSize: 12 }}>
          {box.stereotype}
        </text>
      )}
      <text
        data-part="title"
        x={width / 2}
        y={box.titleBaseline}
        textAnchor="middle"
        style={{ fill: "var(--uml-text)", fontSize: 14, fontWeight: 600, fontStyle: box.italicTitle ? "italic" : undefined }}
      >
        {box.title}
      </text>
      {box.sections.map((section, s) => (
        <g key={s} data-section={s}>
          {section.members.map((m) => (
            <text
              key={m.index}
              data-member-index={m.index}
              x={PAD_X}
              y={m.baseline}
              style={{
                fill: "var(--uml-text)",
                fontSize: 13,
                fontStyle: m.member.isAbstract ? "italic" : undefined,
                textDecoration: m.member.isStatic ? "underline" : undefined,
              }}
            >
              {m.text}
            </text>
          ))}
        </g>
      ))}
      {selected && <rect data-ui="" x={-3} y={-3} width={width + 6} height={height + 6} rx={6} style={{ fill: "none", stroke: "var(--accent)", strokeWidth: 2 }} />}
    </g>
  );
}

function NoteShape({ box, rect, selected }: { box: NoteBox; rect: Rect; selected: boolean }) {
  const { width, height } = box;
  const f = NOTE_FOLD;
  return (
    <g data-note-id={box.id} className="uml-note" transform={`translate(${rect.x} ${rect.y})`} tabIndex={0} role="button" aria-label="Note" aria-pressed={selected}>
      <path
        d={`M0 0 H${width - f} L${width} ${f} V${height} H0 Z`}
        style={{ fill: "var(--uml-note)", stroke: "var(--uml-note-stroke)", strokeWidth: 1.2, strokeLinejoin: "round" }}
      />
      <path d={`M${width - f} 0 V${f} H${width}`} style={{ fill: "none", stroke: "var(--uml-note-stroke)", strokeWidth: 1.2, strokeLinejoin: "round" }} />
      {box.lines.map((line, i) => (
        <text key={i} x={NOTE_PAD} y={NOTE_PAD + 13 + i * NOTE_LINE} style={{ fill: "var(--uml-text)", fontSize: 12.5 }}>
          {line}
        </text>
      ))}
      {selected && <rect data-ui="" x={-3} y={-3} width={width + 6} height={height + 6} rx={5} style={{ fill: "none", stroke: "var(--accent)", strokeWidth: 2 }} />}
    </g>
  );
}

interface DiagramSvgProps {
  diagram: Diagram;
  boxes: Map<string, ShapeBox>;
  rects: Map<string, Rect>;
  selection: Selection | null;
}

/** The drawing itself, in diagram coordinates. */
export const DiagramSvg = memo(function DiagramSvg({ diagram, boxes, rects, selection }: DiagramSvgProps) {
  const geometry = computeRelationGeometry(diagram.relations, rects);
  const byId = new Map(diagram.relations.map((r) => [r.id, r]));
  const checkSelected = (type: Selection["type"], id: string) => selection?.type === type && selection.id === id;
  // Draw the selected relation last so its highlight is on top of other lines.
  const ordered = [...geometry].sort((a, b) => Number(checkSelected("relation", a.id)) - Number(checkSelected("relation", b.id)));
  return (
    <g data-diagram="" style={{ fontFamily: DIAGRAM_FONT_FAMILY }}>
      <g className="uml-note-links">
        {diagram.notes.map((note) => {
          const nr = rects.get(note.id);
          const tr = note.forClass ? rects.get(note.forClass) : undefined;
          const d = nr && tr ? computeNoteConnector(nr, tr) : null;
          return d ? <path key={note.id} d={d} style={{ fill: "none", stroke: "var(--uml-note-stroke)", strokeWidth: 1.2, strokeDasharray: "4 3" }} /> : null;
        })}
      </g>
      <g className="uml-relations">
        {ordered.map((g) => (
          <RelationShape key={g.id} relation={byId.get(g.id)!} geometry={g} selected={checkSelected("relation", g.id)} />
        ))}
      </g>
      <g className="uml-shapes">
        {[...boxes.values()].map((box) => {
          const rect = rects.get(box.id);
          if (!rect) return null;
          return box.kind === "class" ? (
            <ClassShape key={box.id} box={box} rect={rect} selected={checkSelected("class", box.id)} />
          ) : (
            <NoteShape key={box.id} box={box} rect={rect} selected={checkSelected("note", box.id)} />
          );
        })}
      </g>
    </g>
  );
});
