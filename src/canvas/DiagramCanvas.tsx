/**
 * The interactive canvas: pan and zoom, select, drag, draw relations from the
 * connect handle, and edit names, members and notes in place.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getBounds, type Point, type Positions, type Rect } from "../layout/layout";
import type { ClassBox, ShapeBox } from "../layout/metrics";
import type { Diagram } from "../uml/model";
import type { Viewport } from "../state/storage";
import { createRects, DiagramSvg, type Selection } from "./DiagramSvg";

/** What is being edited in place. `new-member` adds to the attribute or method section. */
export type InlineEdit =
  | { kind: "title"; id: string }
  | { kind: "member"; id: string; index: number }
  | { kind: "new-member"; id: string; memberKind: "attribute" | "method" }
  | { kind: "note"; id: string };

export interface DiagramCanvasHandle {
  fit: () => void;
  zoomBy: (factor: number) => void;
  focus: () => void;
  /** Center of the visible area, in diagram coordinates. */
  getVisibleCenter: () => Point;
  /** Scroll so a shape is visible. */
  reveal: (id: string) => void;
}

interface DiagramCanvasProps {
  diagram: Diagram;
  boxes: Map<string, ShapeBox>;
  positions: Positions;
  selection: Selection | null;
  viewport: Viewport | null;
  inlineEdit: InlineEdit | null;
  onViewportChange: (viewport: Viewport) => void;
  onSelect: (selection: Selection | null) => void;
  onMove: (id: string, pos: Point) => void;
  onAddClassAt: (pos: Point) => void;
  /** Released on another class (`to`), or on empty space (`to` null: create a class there). */
  onConnect: (from: string, to: string | null, at: Point) => void;
  onInlineEditChange: (edit: InlineEdit | null) => void;
  onInlineCommit: (edit: InlineEdit, value: string) => void;
  /** Text to start an inline edit with (the source as written). */
  getInlineValue: (edit: InlineEdit) => string;
}

type Gesture =
  | { mode: "pan"; pointerId: number; start: Point; origin: Viewport; moved: boolean }
  | { mode: "drag"; pointerId: number; id: string; start: Point; origin: Point; moved: boolean }
  | { mode: "connect"; pointerId: number; from: string; current: Point }
  | { mode: "pinch"; distance: number; origin: Viewport; center: Point };

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;
const DRAG_THRESHOLD = 4;

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** The diagram element (class, note, relation) under a DOM event target. */
function findTarget(target: EventTarget | null): Selection | null {
  const el = (target as Element | null)?.closest?.("[data-class-id],[data-note-id],[data-relation-id]");
  if (!el) return null;
  const cls = el.getAttribute("data-class-id");
  if (cls !== null) return { type: "class", id: cls };
  const note = el.getAttribute("data-note-id");
  if (note !== null) return { type: "note", id: note };
  return { type: "relation", id: el.getAttribute("data-relation-id")! };
}

export const DiagramCanvas = forwardRef<DiagramCanvasHandle, DiagramCanvasProps>(function DiagramCanvas(props, ref) {
  const { diagram, boxes, positions, selection, inlineEdit, onViewportChange, onSelect } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [view, setView] = useState<Viewport>(props.viewport ?? { x: 40, y: 40, zoom: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const fittedRef = useRef(!!props.viewport);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const pointersRef = useRef(new Map<number, Point>());
  const [dragOverride, setDragOverrideState] = useState<{ id: string; pos: Point } | null>(null);
  const dragOverrideRef = useRef<{ id: string; pos: Point } | null>(null);
  const setDragOverride = (value: { id: string; pos: Point } | null): void => {
    dragOverrideRef.current = value;
    setDragOverrideState(value);
  };

  const rects = useMemo(() => createRects(boxes, positions, dragOverride), [boxes, positions, dragOverride]);

  const setGestureState = (g: Gesture | null): void => {
    gestureRef.current = g;
    setGesture(g);
  };

  const updateView = useCallback(
    (next: Viewport) => {
      viewRef.current = next;
      setView(next);
      onViewportChange(next);
    },
    [onViewportChange],
  );

  useLayoutEffect(() => {
    const host = hostRef.current!;
    const observer = new ResizeObserver(() => setSize({ width: host.clientWidth, height: host.clientHeight }));
    observer.observe(host);
    setSize({ width: host.clientWidth, height: host.clientHeight });
    return () => observer.disconnect();
  }, []);

  const convertToDiagram = useCallback((clientX: number, clientY: number): Point => {
    const box = svgRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - box.left - v.x) / v.zoom, y: (clientY - box.top - v.y) / v.zoom };
  }, []);

  const fit = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    const bounds = getBounds(positions, boxes);
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (!bounds || width < 50 || height < 50) {
      updateView({ x: 40, y: 40, zoom: 1 });
      return;
    }
    const margin = 48;
    const zoom = clampZoom(Math.min(1.25, (width - margin * 2) / bounds.width, (height - margin * 2) / bounds.height));
    updateView({
      x: Math.round(width / 2 - (bounds.x + bounds.width / 2) * zoom),
      y: Math.round(height / 2 - (bounds.y + bounds.height / 2) * zoom),
      zoom,
    });
  }, [positions, boxes, updateView]);

  // Fit once when there is no saved viewport (first visit) and the canvas has a size.
  useEffect(() => {
    if (fittedRef.current || size.width < 50) return;
    fittedRef.current = true;
    fit();
  }, [fit, size.width]);

  const zoomAt = useCallback(
    (factor: number, screen: Point) => {
      const v = viewRef.current;
      const zoom = clampZoom(v.zoom * factor);
      const k = zoom / v.zoom;
      updateView({ x: screen.x - (screen.x - v.x) * k, y: screen.y - (screen.y - v.y) * k, zoom });
    },
    [updateView],
  );

  useImperativeHandle(ref, () => ({
    fit,
    zoomBy: (factor) => zoomAt(factor, { x: (hostRef.current?.clientWidth ?? 0) / 2, y: (hostRef.current?.clientHeight ?? 0) / 2 }),
    focus: () => svgRef.current?.focus(),
    getVisibleCenter: () => {
      const v = viewRef.current;
      const host = hostRef.current!;
      return { x: (host.clientWidth / 2 - v.x) / v.zoom, y: (host.clientHeight / 2 - v.y) / v.zoom };
    },
    reveal: (id) => {
      const rect = rects.get(id);
      const host = hostRef.current;
      if (!rect || !host) return;
      const v = viewRef.current;
      const left = rect.x * v.zoom + v.x;
      const top = rect.y * v.zoom + v.y;
      const right = left + rect.width * v.zoom;
      const bottom = top + rect.height * v.zoom;
      const margin = 24;
      let dx = 0;
      let dy = 0;
      if (left < margin) dx = margin - left;
      else if (right > host.clientWidth - margin) dx = host.clientWidth - margin - right;
      if (top < margin) dy = margin - top;
      else if (bottom > host.clientHeight - margin) dy = host.clientHeight - margin - bottom;
      if (dx || dy) updateView({ ...v, x: v.x + dx, y: v.y + dy });
    },
  }));

  // Wheel: pinch or Ctrl/⌘ + wheel zooms, plain wheel pans. Needs a non-passive listener.
  useEffect(() => {
    const svg = svgRef.current!;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const box = svg.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.0025));
        zoomAt(factor, { x: event.clientX - box.left, y: event.clientY - box.top });
      } else {
        const v = viewRef.current;
        const scale = event.deltaMode === 1 ? 16 : 1;
        updateView({ ...v, x: v.x - event.deltaX * scale, y: v.y - event.deltaY * scale });
      }
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [zoomAt, updateView]);

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      const box = svgRef.current!.getBoundingClientRect();
      setDragOverride(null);
      setGestureState({
        mode: "pinch",
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        origin: viewRef.current,
        center: { x: (a.x + b.x) / 2 - box.left, y: (a.y + b.y) / 2 - box.top },
      });
      return;
    }
    const element = event.target as Element;
    // Commit an open inline edit (its blur handler saves it) before anything else happens.
    if (inlineEdit) (document.activeElement as HTMLElement | null)?.blur?.();
    if (element.closest("[data-connect-handle]")) {
      event.preventDefault();
      svgRef.current!.setPointerCapture(event.pointerId);
      const from = element.closest("[data-connect-handle]")!.getAttribute("data-connect-handle")!;
      setGestureState({ mode: "connect", pointerId: event.pointerId, from, current: convertToDiagram(event.clientX, event.clientY) });
      return;
    }
    // Pointer capture starts only once a drag really moves, so double-clicks keep their target.
    const target = findTarget(element);
    if (target && target.type !== "relation") {
      onSelect(target);
      const origin = positions[target.id];
      if (origin) setGestureState({ mode: "drag", pointerId: event.pointerId, id: target.id, start: { x: event.clientX, y: event.clientY }, origin, moved: false });
      return;
    }
    if (target) {
      onSelect(target);
      return;
    }
    setGestureState({ mode: "pan", pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin: viewRef.current, moved: false });
  };

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (pointersRef.current.has(event.pointerId)) pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gestureRef.current;
    if (!g) return;
    if (g.mode === "pinch") {
      const points = [...pointersRef.current.values()];
      if (points.length < 2) return;
      const [a, b] = points;
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const zoom = clampZoom(g.origin.zoom * (distance / g.distance));
      const k = zoom / g.origin.zoom;
      updateView({ x: g.center.x - (g.center.x - g.origin.x) * k, y: g.center.y - (g.center.y - g.origin.y) * k, zoom });
      return;
    }
    if (event.pointerId !== g.pointerId) return;
    if (g.mode === "pan") {
      const dx = event.clientX - g.start.x;
      const dy = event.clientY - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      if (!g.moved) svgRef.current!.setPointerCapture(event.pointerId);
      gestureRef.current = { ...g, moved: true };
      updateView({ ...g.origin, x: g.origin.x + dx, y: g.origin.y + dy });
    } else if (g.mode === "drag") {
      const dx = (event.clientX - g.start.x) / viewRef.current.zoom;
      const dy = (event.clientY - g.start.y) / viewRef.current.zoom;
      if (!g.moved && Math.hypot(dx, dy) * viewRef.current.zoom < DRAG_THRESHOLD) return;
      if (!g.moved) svgRef.current!.setPointerCapture(event.pointerId);
      gestureRef.current = { ...g, moved: true };
      setDragOverride({ id: g.id, pos: { x: Math.round(g.origin.x + dx), y: Math.round(g.origin.y + dy) } });
    } else if (g.mode === "connect") {
      setGestureState({ ...g, current: convertToDiagram(event.clientX, event.clientY) });
    }
  };

  const endGesture = (event: React.PointerEvent<SVGSVGElement>, cancelled: boolean): void => {
    pointersRef.current.delete(event.pointerId);
    const g = gestureRef.current;
    if (!g) return;
    if (g.mode === "pinch") {
      if (pointersRef.current.size === 0) setGestureState(null);
      return;
    }
    if (event.pointerId !== g.pointerId) return;
    setGestureState(null);
    if (g.mode === "pan" && !g.moved && !cancelled) onSelect(null);
    if (g.mode === "drag") {
      const override = dragOverrideRef.current;
      setDragOverride(null);
      if (g.moved && override && !cancelled) props.onMove(g.id, override.pos);
    }
    if (g.mode === "connect" && !cancelled) {
      const at = convertToDiagram(event.clientX, event.clientY);
      const hit = [...rects].reverse().find(([id, r]) => !id.startsWith("note:") && at.x >= r.x && at.x <= r.x + r.width && at.y >= r.y && at.y <= r.y + r.height);
      const fromRect = rects.get(g.from);
      const insideSource = fromRect && at.x >= fromRect.x && at.x <= fromRect.x + fromRect.width && at.y >= fromRect.y && at.y <= fromRect.y + fromRect.height;
      if (hit && hit[0] !== g.from) props.onConnect(g.from, hit[0], at);
      else if (!hit && !insideSource) props.onConnect(g.from, null, at);
    }
  };

  const onDoubleClick = (event: React.MouseEvent<SVGSVGElement>): void => {
    const element = event.target as Element;
    const target = findTarget(element);
    const at = convertToDiagram(event.clientX, event.clientY);
    if (!target) {
      props.onAddClassAt(at);
      return;
    }
    if (target.type === "note") {
      props.onInlineEditChange({ kind: "note", id: target.id });
      return;
    }
    if (target.type !== "class") return;
    const memberIndex = element.closest("[data-member-index]")?.getAttribute("data-member-index");
    if (memberIndex != null) {
      props.onInlineEditChange({ kind: "member", id: target.id, index: Number(memberIndex) });
      return;
    }
    const box = boxes.get(target.id) as ClassBox;
    const rect = rects.get(target.id)!;
    const localY = at.y - rect.y;
    if (localY <= box.headerHeight) {
      props.onInlineEditChange({ kind: "title", id: target.id });
      return;
    }
    // Double-click on a compartment's empty space adds a member to it.
    const section = box.sections.findIndex((s) => localY >= s.top && localY <= s.top + s.height);
    const isMethodSection = section >= 0 && (box.sections[section].members[0]?.member.kind === "method" || (section === 1 && box.sections.length === 2));
    props.onInlineEditChange({ kind: "new-member", id: target.id, memberKind: isMethodSection ? "method" : "attribute" });
  };

  const onFocusShape = (event: React.FocusEvent<SVGSVGElement>): void => {
    // Keyboard focus on a shape selects it (clicks select on pointer-down already).
    const target = findTarget(event.target);
    if (target && target.type !== "relation" && !(selection?.type === target.type && selection.id === target.id)) onSelect(target);
  };

  const selectedClassRect = selection?.type === "class" ? rects.get(selection.id) : undefined;
  const connectFrom = gesture?.mode === "connect" ? rects.get(gesture.from) : undefined;
  const transform = `translate(${view.x} ${view.y}) scale(${view.zoom})`;
  const gridSize = 24 * view.zoom;
  const isEmpty = boxes.size === 0;

  return (
    <div className="canvas-host" ref={hostRef}>
      <svg
        ref={svgRef}
        className={`diagram-canvas${gesture?.mode === "pan" ? " is-panning" : ""}${gesture?.mode === "connect" ? " is-connecting" : ""}`}
        width={size.width}
        height={size.height}
        tabIndex={0}
        role="application"
        aria-label="Diagram. Double-click to add a class; drag the handle of a selected class to another class to connect them."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endGesture(e, false)}
        onPointerCancel={(e) => endGesture(e, true)}
        onDoubleClick={onDoubleClick}
        onFocus={onFocusShape}
      >
        <defs>
          <pattern id="canvas-grid" width={gridSize} height={gridSize} patternUnits="userSpaceOnUse" x={view.x % gridSize} y={view.y % gridSize}>
            <circle cx={1} cy={1} r={1} className="grid-dot" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#canvas-grid)" className="canvas-bg" />
        <g transform={transform}>
          <DiagramSvg diagram={diagram} boxes={boxes} rects={rects} selection={selection} />
          {selectedClassRect && selection && !gesture && (
            <g data-ui="" data-connect-handle={selection.id} className="connect-handle" transform={`translate(${selectedClassRect.x + selectedClassRect.width + 14} ${selectedClassRect.y + Math.min(selectedClassRect.height / 2, 40)})`}>
              <title>Drag to another class to connect, or to empty space to create a connected class</title>
              <circle r={14 / Math.max(view.zoom, 0.6)} className="connect-hit" />
              <circle r={7} className="connect-dot" />
              <path d="M-3 0 H3 M1 -2.5 L3.5 0 L1 2.5" className="connect-arrow" />
            </g>
          )}
          {gesture?.mode === "connect" && connectFrom && (
            <line
              data-ui=""
              className="connect-preview"
              x1={connectFrom.x + connectFrom.width / 2}
              y1={connectFrom.y + connectFrom.height / 2}
              x2={gesture.current.x}
              y2={gesture.current.y}
            />
          )}
        </g>
      </svg>
      {isEmpty && (
        <div className="canvas-empty">
          <p>Nothing to draw yet.</p>
          <p>Double-click here to add a class, or write <code>class Customer</code> in the text.</p>
        </div>
      )}
      {inlineEdit && <InlineEditor {...props} edit={inlineEdit} rects={rects} view={view} />}
    </div>
  );
});

interface InlineEditorProps extends DiagramCanvasProps {
  edit: InlineEdit;
  rects: Map<string, Rect>;
  view: Viewport;
}

/** A text field laid over the canvas exactly where the edited text is drawn. */
function InlineEditor({ edit, rects, view, boxes, getInlineValue, onInlineCommit, onInlineEditChange }: InlineEditorProps) {
  const [value, setValue] = useState(() => getInlineValue(edit));
  const doneRef = useRef(false);
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const rect = rects.get(edit.id);
  const box = boxes.get(edit.id);
  if (!rect || !box) return null;

  const commit = (): void => {
    if (doneRef.current) return;
    doneRef.current = true;
    onInlineCommit(edit, value);
  };
  const cancel = (): void => {
    doneRef.current = true;
    onInlineEditChange(null);
  };

  let top = rect.y;
  let left = rect.x;
  let width = rect.width;
  let height = 22;
  let fontSize = 13;
  let className = "inline-edit";
  if (box.kind === "class") {
    if (edit.kind === "title") {
      top = rect.y + box.titleBaseline - 16;
      height = 22;
      fontSize = 14;
      className += " is-title";
    } else if (edit.kind === "member") {
      const member = box.sections.flatMap((s) => s.members).find((m) => m.index === edit.index);
      top = rect.y + (member ? member.baseline - 15 : box.headerHeight);
    } else if (edit.kind === "new-member") {
      const section = box.sections.find((s) => s.members[0]?.member.kind === edit.memberKind) ?? box.sections[edit.memberKind === "method" ? box.sections.length - 1 : 0];
      top = rect.y + (section ? section.top + section.height - 4 : box.height);
    }
    width = Math.max(rect.width, 180);
  } else {
    height = Math.max(rect.height, 60);
    width = Math.max(rect.width, 200);
  }

  const style: React.CSSProperties = {
    left: left * view.zoom + view.x - 2,
    top: top * view.zoom + view.y,
    width: width * view.zoom + 4,
    height: height * view.zoom,
    fontSize: fontSize * view.zoom,
  };
  const placeholder =
    edit.kind === "new-member" ? (edit.memberKind === "method" ? "+method(arg Type) Return" : "+Type name") : edit.kind === "title" ? "Class name" : "";
  const label = edit.kind === "title" ? "Class name" : edit.kind === "note" ? "Note text" : edit.kind === "new-member" ? `New ${edit.memberKind}` : "Member";

  if (edit.kind === "note") {
    return (
      <textarea
        ref={inputRef}
        className={`${className} is-note`}
        style={style}
        value={value}
        aria-label={label}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") cancel();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) commit();
        }}
      />
    );
  }
  return (
    <input
      ref={inputRef}
      className={className}
      style={style}
      value={value}
      placeholder={placeholder}
      aria-label={label}
      spellCheck={false}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") cancel();
        if (e.key === "Enter") commit();
      }}
    />
  );
}
