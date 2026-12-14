/**
 * Document state: the Mermaid text plus shape positions, with one undo
 * history for both. Typing bursts coalesce into a single undo step.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createShapeBoxes, placeMissing, prunePositions, transferRenamedPosition, type Positions } from "../layout/layout";
import type { Diagram } from "../uml/model";
import { parseDiagram } from "../uml/parser";
import { createHistory, pushHistory, redoHistory, replacePresent, undoHistory, type History } from "./history";
import { loadDocument, saveDocument } from "./storage";

export interface Snapshot {
  text: string;
  positions: Positions;
}

export const SAMPLE_TEXT = `classDiagram
  %% Edit this text, or double-click the diagram to add a class.
  direction TB

  class Shape {
    <<abstract>>
    +String name
    #Point origin
    +area()* double
    +moveTo(Point p) void
  }

  class Circle {
    -double radius
    +area() double
  }

  class Rectangle {
    -double width
    -double height
    +area() double
  }

  class Drawable {
    <<interface>>
    +draw(Canvas c) void
  }

  class Canvas {
    +List~Shape~ shapes
    +add(Shape s) void
  }

  Shape <|-- Circle
  Shape <|-- Rectangle
  Shape ..|> Drawable
  Canvas "1" o-- "*" Shape : contains
  note for Drawable "Everything on a canvas\\ncan draw itself."
`;

/** Typing within this many milliseconds of the last keystroke joins the same undo step. */
const TYPING_COALESCE_MS = 1200;
/** Positions of removed shapes are kept (so retyping a name finds its place) up to this many. */
const MAX_STALE_POSITIONS = 100;

export interface DocumentApi {
  text: string;
  positions: Positions;
  diagram: Diagram;
  boxes: ReturnType<typeof createShapeBoxes>;
  canUndo: boolean;
  canRedo: boolean;
  /** Text typed in the editor (coalesced undo). */
  setTextFromEditor: (text: string) => void;
  /** A discrete edit (canvas action, file open); one undo step. Positions may change too. */
  commit: (text: string, positions?: Positions) => void;
  /** Move shapes; one undo step. */
  commitPositions: (positions: Positions) => void;
  undo: () => void;
  redo: () => void;
  /** Persist immediately (before reloading into an update). */
  flush: () => void;
}

function createInitialSnapshot(): Snapshot {
  return loadDocument() ?? { text: SAMPLE_TEXT, positions: {} };
}

/** Give every shape of the parsed text a position, keeping existing ones. */
function completePositions(previous: Snapshot | null, text: string, positions: Positions): Positions {
  const diagram = parseDiagram(text);
  const boxes = createShapeBoxes(diagram);
  let next = positions;
  if (previous) {
    const before = createShapeBoxes(parseDiagram(previous.text));
    next = transferRenamedPosition([...before.keys()], [...boxes.keys()], next);
  }
  next = placeMissing(diagram, boxes, next);
  if (Object.keys(next).length > boxes.size + MAX_STALE_POSITIONS) next = prunePositions(next, boxes.keys());
  return next;
}

export function useDocument(): DocumentApi {
  const [history, setHistory] = useState<History<Snapshot>>(() => {
    const initial = createInitialSnapshot();
    return createHistory({ text: initial.text, positions: completePositions(null, initial.text, initial.positions) });
  });
  const lastTypingRef = useRef(0);
  const historyRef = useRef(history);
  historyRef.current = history;

  const { text, positions } = history.present;
  const diagram = useMemo(() => parseDiagram(text), [text]);
  const boxes = useMemo(() => createShapeBoxes(diagram), [diagram]);

  const setTextFromEditor = useCallback((nextText: string) => {
    // Decide outside the updater: React may run updaters twice (StrictMode).
    const now = Date.now();
    const coalesce = now - lastTypingRef.current < TYPING_COALESCE_MS;
    lastTypingRef.current = now;
    setHistory((h) => {
      if (nextText === h.present.text) return h;
      const snapshot = { text: nextText, positions: completePositions(h.present, nextText, h.present.positions) };
      return coalesce && h.past.length > 0 ? replacePresent(h, snapshot) : pushHistory(h, snapshot);
    });
  }, []);

  const commit = useCallback((nextText: string, nextPositions?: Positions) => {
    lastTypingRef.current = 0;
    setHistory((h) => {
      const base = nextPositions ?? h.present.positions;
      const snapshot = { text: nextText, positions: completePositions(h.present, nextText, base) };
      if (snapshot.text === h.present.text && snapshot.positions === h.present.positions) return h;
      return pushHistory(h, snapshot);
    });
  }, []);

  const commitPositions = useCallback((nextPositions: Positions) => {
    lastTypingRef.current = 0;
    setHistory((h) => pushHistory(h, { text: h.present.text, positions: nextPositions }));
  }, []);

  const undo = useCallback(() => {
    lastTypingRef.current = 0;
    setHistory(undoHistory);
  }, []);
  const redo = useCallback(() => {
    lastTypingRef.current = 0;
    setHistory(redoHistory);
  }, []);

  // Autosave shortly after each change.
  useEffect(() => {
    const timer = setTimeout(() => saveDocument(history.present), 250);
    return () => clearTimeout(timer);
  }, [history.present]);

  const flush = useCallback(() => saveDocument(historyRef.current.present), []);

  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [flush]);

  return {
    text,
    positions,
    diagram,
    boxes,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    setTextFromEditor,
    commit,
    commitPositions,
    undo,
    redo,
    flush,
  };
}
