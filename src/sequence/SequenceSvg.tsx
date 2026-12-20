/**
 * Drawing of a sequence diagram from its layout: participant heads and feet,
 * lifelines, activation bars, messages, notes and frames. As in the class
 * drawing, colors are `--uml-*` variables and `data-ui` marks what the export
 * drops.
 */
import { memo, type ReactNode } from "react";
import { LABEL_STYLE } from "../canvas/DiagramSvg";
import type { Selection } from "../canvas/DiagramCanvas";
import type { Rect } from "../layout/layout";
import { DIAGRAM_FONT_FAMILY, NOTE_FOLD } from "../layout/metrics";
import type { ArrowHead } from "./model";
import {
  ACTIVATION_WIDTH,
  ACTOR_FIGURE,
  HEAD_LINE,
  SEQ_NOTE_LINE,
  SEQ_NOTE_PAD,
  SEQ_TEXT_LINE,
  type FrameLayout,
  type MessageLayout,
  type NoteLayout,
  type ParticipantLayout,
  type SequenceLayout,
} from "./layout";

const STROKE = "var(--uml-stroke)";
const EDGE = "var(--uml-edge)";
/** Self messages go this far right of the lifeline and come back this much lower. */
export const SELF_LOOP_WIDTH = 34;
export const SELF_LOOP_HEIGHT = 20;

function SelectionOutline({ rect, radius = 5 }: { rect: Rect; radius?: number }) {
  return <rect data-ui="" x={rect.x - 3} y={rect.y - 3} width={rect.width + 6} height={rect.height + 6} rx={radius} style={{ fill: "none", stroke: "var(--accent)", strokeWidth: 2 }} />;
}

/** The stick figure of an actor, its feet at `bottom`. */
function ActorFigure({ x, bottom }: { x: number; bottom: number }) {
  const top = bottom - ACTOR_FIGURE + 2;
  const style = { fill: "none", stroke: STROKE, strokeWidth: 1.4, strokeLinecap: "round" } as const;
  return (
    <g>
      <circle cx={x} cy={top + 7} r={7} style={{ ...style, fill: "var(--uml-box)" }} />
      <path d={`M${x} ${top + 14} V${top + 26} M${x - 11} ${top + 18} H${x + 11} M${x - 9} ${bottom - 2} L${x} ${top + 26} L${x + 9} ${bottom - 2}`} style={style} />
    </g>
  );
}

/** A participant's box (or actor figure) with its name, at the top or the bottom of the lifeline. */
function ParticipantHead({ p, rect, actor, typed, selected, focusable }: { p: ParticipantLayout; rect: Rect; actor: boolean; typed: boolean; selected: boolean; focusable: boolean }) {
  const lines = p.lines;
  // Actors put their name under the figure; boxes center it.
  const firstBaseline = actor ? rect.y + rect.height - lines.length * HEAD_LINE + 13 : rect.y + (rect.height - lines.length * HEAD_LINE) / 2 + 13;
  return (
    <g
      data-participant-id={p.key}
      className="seq-participant"
      tabIndex={focusable ? 0 : undefined}
      role={focusable ? "button" : undefined}
      aria-label={focusable ? `${actor ? "Actor" : "Participant"} ${p.title}` : undefined}
      aria-pressed={focusable ? selected : undefined}
    >
      {actor ? (
        <>
          <rect data-ui="" x={rect.x} y={rect.y} width={rect.width} height={rect.height} style={{ fill: "transparent" }} />
          <ActorFigure x={p.x} bottom={rect.y + rect.height - lines.length * HEAD_LINE} />
        </>
      ) : (
        <rect x={rect.x} y={rect.y} width={rect.width} height={rect.height} rx={4} style={{ fill: "var(--uml-header)", stroke: STROKE, strokeWidth: 1.3 }} />
      )}
      {lines.map((line, i) => {
        const isType = typed && i === 0;
        return (
          <text
            key={i}
            data-part={isType ? undefined : "title"}
            x={p.x}
            y={firstBaseline + i * HEAD_LINE}
            textAnchor="middle"
            style={{ fill: isType ? "var(--uml-muted)" : "var(--uml-text)", fontSize: isType ? 12 : 14, fontWeight: isType ? 400 : 600 }}
          >
            {line}
          </text>
        );
      })}
      {selected && <SelectionOutline rect={rect} />}
    </g>
  );
}

/** Arrowhead at `tip`, pointing in direction `dir` (+1 right, -1 left). */
function MessageHead({ head, tip, y, dir }: { head: ArrowHead; tip: number; y: number; dir: number }) {
  const back = tip - dir * 10;
  if (head === "arrow") return <polygon points={`${tip},${y} ${back},${y - 4.5} ${back},${y + 4.5}`} style={{ fill: EDGE, stroke: EDGE, strokeWidth: 1, strokeLinejoin: "round" }} />;
  if (head === "open") return <polyline points={`${back},${y - 5} ${tip},${y} ${back},${y + 5}`} style={{ fill: "none", stroke: EDGE, strokeWidth: 1.4, strokeLinejoin: "round", strokeLinecap: "round" }} />;
  if (head === "cross") {
    const c = tip - dir * 6;
    return <path d={`M${c - 5} ${y - 5} L${c + 5} ${y + 5} M${c - 5} ${y + 5} L${c + 5} ${y - 5}`} style={{ stroke: EDGE, strokeWidth: 1.6, strokeLinecap: "round" }} />;
  }
  return null;
}

function MessageShape({ layout, selected }: { layout: MessageLayout; selected: boolean }) {
  const { message: m, x1, x2, y, lines, rect, self, number } = layout;
  const dash = m.arrow.dashed ? "6 4" : undefined;
  const path = self ? `M${x1} ${y} H${x1 + SELF_LOOP_WIDTH} V${y + SELF_LOOP_HEIGHT} H${x1}` : `M${x1} ${y} H${x2}`;
  const endY = self ? y + SELF_LOOP_HEIGHT : y;
  const dir = self ? -1 : Math.sign(x2 - x1) || 1;
  const textX = self ? x1 + 8 : (x1 + x2) / 2;
  return (
    <g data-message-id={m.id} className="seq-message" tabIndex={0} role="button" aria-label={`Message from ${m.from} to ${m.to}${m.text ? `: ${m.text}` : ""}`} aria-pressed={selected}>
      <rect data-ui="" x={rect.x} y={rect.y} width={rect.width} height={rect.height} style={{ fill: "transparent" }} />
      {selected && <path data-ui="" d={path} style={{ fill: "none", stroke: "var(--accent-soft)", strokeWidth: 8, strokeLinecap: "round", strokeLinejoin: "round" }} />}
      <path d={path} style={{ fill: "none", stroke: EDGE, strokeWidth: 1.3, strokeDasharray: dash }} />
      <MessageHead head={m.arrow.head} tip={x2} y={endY} dir={dir} />
      {m.arrow.bidirectional && <MessageHead head={m.arrow.head} tip={x1} y={y} dir={self ? -1 : -dir} />}
      {lines.map((line, i) => (
        <text key={i} data-part="text" x={textX} y={rect.y + 13 + i * SEQ_TEXT_LINE} textAnchor={self ? "start" : "middle"} style={{ fill: "var(--uml-text)", fontSize: 13 }}>
          {line}
        </text>
      ))}
      {number !== null && (
        <g>
          <circle cx={x1} cy={y} r={9} style={{ fill: EDGE }} />
          <text x={x1} y={y + 3.5} textAnchor="middle" style={{ fill: "var(--uml-paper)", fontSize: 10, fontWeight: 600 }}>
            {number}
          </text>
        </g>
      )}
    </g>
  );
}

function NoteShape({ layout, selected }: { layout: NoteLayout; selected: boolean }) {
  const { note, rect, lines } = layout;
  const f = NOTE_FOLD;
  const { x, y, width, height } = rect;
  return (
    <g data-note-id={note.id} className="seq-note" tabIndex={0} role="button" aria-label={`Note ${note.placement} ${note.targets.join(", ")}`} aria-pressed={selected}>
      <path d={`M${x} ${y} H${x + width - f} L${x + width} ${y + f} V${y + height} H${x} Z`} style={{ fill: "var(--uml-note)", stroke: "var(--uml-note-stroke)", strokeWidth: 1.2, strokeLinejoin: "round" }} />
      <path d={`M${x + width - f} ${y} V${y + f} H${x + width}`} style={{ fill: "none", stroke: "var(--uml-note-stroke)", strokeWidth: 1.2, strokeLinejoin: "round" }} />
      {lines.map((line, i) => (
        <text key={i} x={x + SEQ_NOTE_PAD} y={y + SEQ_NOTE_PAD + 12 + i * SEQ_NOTE_LINE} style={{ fill: "var(--uml-text)", fontSize: 12.5 }}>
          {line}
        </text>
      ))}
      {selected && <SelectionOutline rect={rect} />}
    </g>
  );
}

/** Whether a `rect` block's label is a color the browser understands. */
function checkColor(value: string): boolean {
  return typeof CSS !== "undefined" && typeof CSS.supports === "function" ? CSS.supports("color", value) : /^(#|rgb|hsl)/.test(value);
}

/** Background of a `rect` block. */
function HighlightShape({ frame, selected }: { frame: FrameLayout; selected: boolean }) {
  const { rect, block } = frame;
  const color = block.label && checkColor(block.label) ? block.label : "var(--uml-header)";
  return (
    <g data-block-id={block.id} className="seq-block" tabIndex={0} role="button" aria-label={`Highlight ${block.label}`} aria-pressed={selected}>
      <rect x={rect.x} y={rect.y} width={rect.width} height={rect.height} rx={3} style={{ fill: color, fillOpacity: "var(--uml-highlight-opacity)", stroke: "none" }} />
      {selected && <SelectionOutline rect={rect} />}
    </g>
  );
}

/** Outline of a `loop`, `alt`, ... block with its keyword tab, condition and branch dividers. */
function FrameShape({ frame, selected }: { frame: FrameLayout; selected: boolean }) {
  const { rect, block, tabWidth, dividers } = frame;
  const { x, y, width, height } = rect;
  return (
    <g className="seq-frame">
      <rect x={x} y={y} width={width} height={height} style={{ fill: "none", stroke: STROKE, strokeWidth: 1.2 }} />
      <g data-block-id={block.id} tabIndex={0} role="button" aria-label={`${block.kind} ${block.label}`} aria-pressed={selected}>
        <path d={`M${x} ${y} H${x + tabWidth} V${y + 14} L${x + tabWidth - 8} ${y + 22} H${x} Z`} style={{ fill: "var(--uml-header)", stroke: STROKE, strokeWidth: 1.2, strokeLinejoin: "round" }} />
        <text x={x + 8} y={y + 15} style={{ fill: "var(--uml-text)", fontSize: 12, fontWeight: 600 }}>
          {block.kind}
        </text>
        {block.label && (
          <text data-part="label" x={x + tabWidth + 8} y={y + 15} style={{ ...LABEL_STYLE, fontSize: 13 }}>
            [{block.label}]
          </text>
        )}
      </g>
      {dividers.map((d, i) => (
        <g key={i}>
          <line x1={x} x2={x + width} y1={d.y} y2={d.y} style={{ stroke: STROKE, strokeWidth: 1, strokeDasharray: "5 4" }} />
          {d.label && (
            <text x={x + 10} y={d.y + 16} style={{ ...LABEL_STYLE, fontSize: 13 }}>
              [{d.label}]
            </text>
          )}
        </g>
      ))}
      {selected && <SelectionOutline rect={rect} radius={2} />}
    </g>
  );
}

interface SequenceSvgProps {
  layout: SequenceLayout;
  /** Participants drawn as stick figures, and those with a `«type»` line. */
  actors: Set<string>;
  typed: Set<string>;
  title: string | null;
  selection: Selection | null;
}

export const SequenceSvg = memo(function SequenceSvg({ layout, actors, typed, title, selection }: SequenceSvgProps) {
  const checkSelected = (type: string, id: string): boolean => selection?.type === type && selection.id === id;
  const highlights = layout.frames.filter((f) => f.block.kind === "rect");
  const frames = layout.frames.filter((f) => f.block.kind !== "rect");
  let heading: ReactNode = null;
  if (title) {
    const left = Math.min(0, ...layout.participants.map((p) => p.head.x));
    const right = Math.max(0, ...layout.participants.map((p) => p.head.x + p.head.width));
    heading = (
      <text x={(left + right) / 2} y={-18} textAnchor="middle" style={{ fill: "var(--uml-text)", fontSize: 16, fontWeight: 600 }}>
        {title}
      </text>
    );
  }
  return (
    <g data-diagram="" style={{ fontFamily: DIAGRAM_FONT_FAMILY }}>
      {heading}
      <g className="seq-highlights">
        {highlights.map((f) => (
          <HighlightShape key={f.block.id} frame={f} selected={checkSelected("block", f.block.id)} />
        ))}
      </g>
      <g className="seq-lifelines">
        {layout.participants.map((p) => (
          <line key={p.id} x1={p.x} x2={p.x} y1={p.head.y + p.head.height} y2={p.foot.y} style={{ stroke: "var(--uml-muted)", strokeWidth: 1, strokeDasharray: "5 4" }} />
        ))}
      </g>
      <g className="seq-activations">
        {layout.activations.map((a, i) => (
          <rect key={i} x={a.x - ACTIVATION_WIDTH / 2} y={a.y1} width={ACTIVATION_WIDTH} height={Math.max(a.y2 - a.y1, 4)} style={{ fill: "var(--uml-header)", stroke: STROKE, strokeWidth: 1.1 }} />
        ))}
      </g>
      <g className="seq-frames">
        {frames.map((f) => (
          <FrameShape key={f.block.id} frame={f} selected={checkSelected("block", f.block.id)} />
        ))}
      </g>
      <g className="seq-messages">
        {layout.messages.map((m) => (
          <MessageShape key={m.message.id} layout={m} selected={checkSelected("message", m.message.id)} />
        ))}
      </g>
      <g className="seq-notes">
        {layout.notes.map((n) => (
          <NoteShape key={n.note.id} layout={n} selected={checkSelected("note", n.note.id)} />
        ))}
      </g>
      <g className="seq-participants">
        {layout.participants.map((p) => {
          const selected = checkSelected("participant", p.key);
          const actor = actors.has(p.id);
          return (
            <g key={p.id}>
              <ParticipantHead p={p} rect={p.head} actor={actor} typed={typed.has(p.id)} selected={selected} focusable />
              <ParticipantHead p={p} rect={p.foot} actor={actor} typed={typed.has(p.id)} selected={selected} focusable={false} />
            </g>
          );
        })}
      </g>
    </g>
  );
});
