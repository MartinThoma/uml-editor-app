/**
 * The interactive canvas shared by all diagram types: pan and zoom, select,
 * drag, draw connections from the connect handle, and edit text in place.
 * What is drawn, what can be hit and where in-place editors go comes from the
 * diagram type's `CanvasMode`.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Point, Rect } from "../layout/layout";
import type { Viewport } from "../state/storage";

/** A selected diagram element. `type` depends on the diagram type (class, relation, participant, ...). */
export interface Selection {
  type: string;
  id: string;
}

/** What is being edited in place. */
export interface InlineEdit {
  kind: string;
  id: string;
  /** Which member, description, ... (when the element has several texts). */
  index?: number;
  /** For new class members: the compartment. */
  memberKind?: "attribute" | "method";
}

/** Where an in-place editor goes, in diagram coordinates. */
export interface InlineGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  label: string;
  placeholder?: string;
  multiline?: boolean;
  className?: string;
}

/** The round handle next to the selection that starts a connection. */
export interface ConnectHandle {
  id: string;
  x: number;
  y: number;
  title: string;
}

/** What a diagram type plugs into the canvas. */
export interface CanvasMode {
  ariaLabel: string;
  emptyHint: ReactNode;
  isEmpty: boolean;
  /** Rectangles of selectable shapes; `override` moves one while it is dragged. */
  computeRects: (override: { id: string; pos: Point } | null) => Map<string, Rect>;
  /** The drawing, in diagram coordinates. Elements only needed for interaction carry `data-ui`. */
  renderDrawing: (rects: Map<string, Rect>, selection: Selection | null, dragOverride: { id: string; pos: Point } | null) => ReactNode;
  /** The element under a DOM event target. */
  findTarget: (element: Element) => Selection | null;
  checkDraggable: (target: Selection) => boolean;
  /** Restrict where a dragged shape can go (sequence participants move sideways only). */
  constrainDrag?: (id: string, pos: Point, origin: Point) => Point;
  getHandle: (selection: Selection, rects: Map<string, Rect>) => ConnectHandle | null;
  /** The shape a connection was dropped on: an id, `null` for empty space, `undefined` to cancel. */
  findDropTarget: (at: Point, from: string, rects: Map<string, Rect>) => string | null | undefined;
  getInlineGeometry: (edit: InlineEdit, rects: Map<string, Rect>) => InlineGeometry | null;
}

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
  mode: CanvasMode;
  selection: Selection | null;
  viewport: Viewport | null;
  inlineEdit: InlineEdit | null;
  onViewportChange: (viewport: Viewport) => void;
  onSelect: (selection: Selection | null) => void;
  onMove: (id: string, pos: Point) => void;
  onDoubleClick: (target: Selection | null, element: Element, at: Point, rects: Map<string, Rect>) => void;
  /** Released on another shape (`to`), or on empty space (`to` null). */
  onConnect: (from: string, to: string | null, at: Point) => void;
  onInlineEditChange: (edit: InlineEdit | null) => void;
  onInlineCommit: (edit: InlineEdit, value: string) => void;
  /** Text to start an inline edit with (the source as written). */
  getInlineValue: (edit: InlineEdit) => string;
}

type Gesture =
  | { mode: "pan"; pointerId: number; start: Point; origin: Viewport; moved: boolean }
  | { mode: "drag"; pointerId: number; id: string; start: Point; origin: Point; moved: boolean }
  | { mode: "connect"; pointerId: number; from: string; anchor: Point; current: Point }
  | { mode: "pinch"; distance: number; origin: Viewport; center: Point };

/** How long after a press on a shape the inspector lets clicks through (the second click of a double-click). */
const DOUBLE_CLICK_WINDOW = 500;
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;
const DRAG_THRESHOLD = 4;

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

function getRectsBounds(rects: Map<string, Rect>): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects.values()) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return minX === Infinity ? null : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export const DiagramCanvas = forwardRef<DiagramCanvasHandle, DiagramCanvasProps>(function DiagramCanvas(props, ref) {
  const { mode, selection, inlineEdit, onViewportChange, onSelect } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const drawingRef = useRef<SVGGElement>(null);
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

  const rects = useMemo(() => mode.computeRects(dragOverride), [mode, dragOverride]);

  // Selecting a shape opens the inspector, which may cover the shape: while a double-click
  // can still follow, `.is-pressing` lets clicks pass through the inspector (see styles.css).
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markPressing = (): void => {
    const host = hostRef.current;
    if (!host) return;
    host.classList.add("is-pressing");
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => host.classList.remove("is-pressing"), DOUBLE_CLICK_WINDOW);
  };
  useEffect(() => () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
  }, []);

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
    // The drawing's own bounding box includes labels, lifelines and frames; fall back to the shapes.
    let bounds: Rect | null = null;
    try {
      const box = drawingRef.current?.getBBox();
      if (box && box.width > 0 && box.height > 0) bounds = { x: box.x, y: box.y, width: box.width, height: box.height };
    } catch {
      bounds = null;
    }
    bounds ??= getRectsBounds(mode.computeRects(null));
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
  }, [mode, updateView]);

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
      const rect = mode.computeRects(null).get(id);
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

  const handle = selection && !gesture ? mode.getHandle(selection, rects) : null;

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
    if (element.closest("[data-connect-handle]") && handle) {
      event.preventDefault();
      svgRef.current!.setPointerCapture(event.pointerId);
      const at = convertToDiagram(event.clientX, event.clientY);
      setGestureState({ mode: "connect", pointerId: event.pointerId, from: handle.id, anchor: { x: handle.x, y: handle.y }, current: at });
      return;
    }
    // Pointer capture starts only once a drag really moves, so double-clicks keep their target.
    const target = mode.findTarget(element);
    if (target) {
      markPressing();
      onSelect(target);
      const rect = rects.get(target.id);
      if (rect && mode.checkDraggable(target)) {
        setGestureState({ mode: "drag", pointerId: event.pointerId, id: target.id, start: { x: event.clientX, y: event.clientY }, origin: { x: rect.x, y: rect.y }, moved: false });
      }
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
      let pos = { x: Math.round(g.origin.x + dx), y: Math.round(g.origin.y + dy) };
      if (mode.constrainDrag) pos = mode.constrainDrag(g.id, pos, g.origin);
      setDragOverride({ id: g.id, pos });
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
      const to = mode.findDropTarget(at, g.from, rects);
      if (to !== undefined) props.onConnect(g.from, to, at);
    }
  };

  const onDoubleClick = (event: React.MouseEvent<SVGSVGElement>): void => {
    const element = event.target as Element;
    if (element.closest("[data-connect-handle]")) return;
    props.onDoubleClick(mode.findTarget(element), element, convertToDiagram(event.clientX, event.clientY), rects);
  };

  const onFocusShape = (event: React.FocusEvent<SVGSVGElement>): void => {
    // Keyboard focus on a shape selects it (clicks select on pointer-down already).
    const target = mode.findTarget(event.target as Element);
    if (target && !(selection?.type === target.type && selection.id === target.id)) onSelect(target);
  };

  const transform = `translate(${view.x} ${view.y}) scale(${view.zoom})`;
  const gridSize = 24 * view.zoom;

  return (
    <div className="canvas-host" ref={hostRef}>
      <svg
        ref={svgRef}
        className={`diagram-canvas${gesture?.mode === "pan" ? " is-panning" : ""}${gesture?.mode === "connect" ? " is-connecting" : ""}`}
        width={size.width}
        height={size.height}
        tabIndex={0}
        role="application"
        aria-label={mode.ariaLabel}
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
          <g ref={drawingRef}>{mode.renderDrawing(rects, selection, dragOverride)}</g>
          {handle && (
            <g data-ui="" data-connect-handle={handle.id} className="connect-handle" transform={`translate(${handle.x} ${handle.y})`}>
              <title>{handle.title}</title>
              <circle r={14 / Math.max(view.zoom, 0.6)} className="connect-hit" />
              <circle r={7} className="connect-dot" />
              <path d="M-3 0 H3 M1 -2.5 L3.5 0 L1 2.5" className="connect-arrow" />
            </g>
          )}
          {gesture?.mode === "connect" && (
            <line data-ui="" className="connect-preview" x1={gesture.anchor.x} y1={gesture.anchor.y} x2={gesture.current.x} y2={gesture.current.y} />
          )}
        </g>
      </svg>
      {mode.isEmpty && <div className="canvas-empty">{mode.emptyHint}</div>}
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
function InlineEditor({ edit, rects, view, mode, getInlineValue, onInlineCommit, onInlineEditChange }: InlineEditorProps) {
  const [value, setValue] = useState(() => getInlineValue(edit));
  const doneRef = useRef(false);
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const geometry = mode.getInlineGeometry(edit, rects);
  if (!geometry) return null;

  const commit = (): void => {
    if (doneRef.current) return;
    doneRef.current = true;
    onInlineCommit(edit, value);
  };
  const cancel = (): void => {
    doneRef.current = true;
    onInlineEditChange(null);
  };

  const style: React.CSSProperties = {
    left: geometry.x * view.zoom + view.x - 2,
    top: geometry.y * view.zoom + view.y,
    width: geometry.width * view.zoom + 4,
    height: geometry.height * view.zoom,
    fontSize: geometry.fontSize * view.zoom,
  };
  const className = `inline-edit${geometry.className ? ` ${geometry.className}` : ""}`;

  if (geometry.multiline) {
    return (
      <textarea
        ref={inputRef}
        className={`${className} is-note`}
        style={style}
        value={value}
        aria-label={geometry.label}
        placeholder={geometry.placeholder}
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
      placeholder={geometry.placeholder}
      aria-label={geometry.label}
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
