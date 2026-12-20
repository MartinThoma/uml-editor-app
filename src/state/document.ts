/**
 * Document state: the saved diagrams, and of the open one the Mermaid text
 * plus shape positions, with one undo history for both. Typing bursts
 * coalesce into a single undo step. Each diagram keeps its undo history while
 * the page is open, so switching back and forth keeps it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { detectDiagramKind } from "../common/source";
import { createShapeBoxes, placeMissing, prunePositions, transferRenamedPosition, type Positions } from "../layout/layout";
import { createStateBoxes, placeMissingStates } from "../statechart/layout";
import { parseStateDiagram } from "../statechart/parser";
import { parseDiagram } from "../uml/parser";
import { createHistory, pushHistory, redoHistory, replacePresent, undoHistory, type History } from "./history";
import { createDiagramId, createEntry, openLibrary, removeEntry, setActiveId, sortEntries, updateIndex, upsertEntry } from "./library";
import { loadDiagram, loadIndex, removeDiagram, saveDiagram, INDEX_KEY, type DiagramEntry, type DiagramIndex } from "./storage";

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
  /** Id of the open diagram. */
  id: string;
  /** The saved diagrams, newest first. */
  entries: DiagramEntry[];
  text: string;
  positions: Positions;
  canUndo: boolean;
  canRedo: boolean;
  /** Text typed in the editor (coalesced undo). */
  setTextFromEditor: (text: string) => void;
  /** A discrete edit (canvas action); one undo step. Positions may change too. */
  commit: (text: string, positions?: Positions) => void;
  /** Move shapes; one undo step. */
  commitPositions: (positions: Positions) => void;
  undo: () => void;
  redo: () => void;
  /** Persist immediately (before reloading into an update). */
  flush: () => void;
  /** Save the open diagram and open another; false if it is no longer stored. */
  switchTo: (id: string) => boolean;
  /** Save the open diagram and open a new one with this text; `name` is a chosen name. */
  create: (text: string, name?: string) => void;
  /** Choose a name; an empty one goes back to the name derived from the content. */
  rename: (id: string, name: string) => void;
  /** Delete a diagram. Deleting the open one opens the newest other one, or a new empty class diagram. */
  remove: (id: string) => void;
}

/** The open diagram and its history: kept together so a save never writes one diagram's text under another's id. */
interface Session {
  id: string;
  history: History<Snapshot>;
}

export interface DocumentOptions {
  /** Called once when a save fails (storage full or disabled). */
  onSaveFailed?: () => void;
  /** Text of the diagram left behind when the last one is deleted. */
  emptyText?: string;
}

function createSession(id: string, snapshot: Snapshot): Session {
  return { id, history: createHistory({ text: snapshot.text, positions: completePositions(null, snapshot.text, snapshot.positions) }) };
}

/** Ids of everything with a stored position (classes and notes, or states and notes). */
function listPositionedIds(text: string): string[] {
  const kind = detectDiagramKind(text);
  if (kind === "class") return [...createShapeBoxes(parseDiagram(text)).keys()];
  if (kind === "state") return [...createStateBoxes(parseStateDiagram(text)).keys()];
  return [];
}

/**
 * Give every shape of the parsed text a position, keeping existing ones.
 * Sequence diagrams and Gantt charts are laid out from the text alone and store nothing.
 */
function completePositions(previous: Snapshot | null, text: string, positions: Positions): Positions {
  const kind = detectDiagramKind(text);
  if (kind === "sequence" || kind === "gantt") return positions;
  let next = positions;
  if (previous && detectDiagramKind(previous.text) === kind) next = transferRenamedPosition(listPositionedIds(previous.text), listPositionedIds(text), next);
  let ids: string[];
  if (kind === "class") {
    const diagram = parseDiagram(text);
    const boxes = createShapeBoxes(diagram);
    next = placeMissing(diagram, boxes, next);
    ids = [...boxes.keys()];
  } else {
    const diagram = parseStateDiagram(text);
    const boxes = createStateBoxes(diagram);
    next = placeMissingStates(diagram, boxes, next);
    ids = [...boxes.keys()];
  }
  if (Object.keys(next).length > ids.length + MAX_STALE_POSITIONS) next = prunePositions(next, ids);
  return next;
}

export function useDocument(options: DocumentOptions = {}): DocumentApi {
  const [initial] = useState(() => openLibrary(SAMPLE_TEXT));
  const [session, setSessionState] = useState<Session>(() => createSession(initial.id, initial.doc));
  const [index, setIndexState] = useState<DiagramIndex>(initial.index);
  const lastTypingRef = useRef(0);
  const sessionRef = useRef(session);
  const indexRef = useRef(index);
  /** The snapshot last written to storage, per diagram id; unchanged diagrams are not written again. */
  const savedRef = useRef<{ id: string; snapshot: Snapshot | null }>({ id: session.id, snapshot: session.history.present });
  /** Undo histories of the diagrams opened in this page. */
  const historiesRef = useRef(new Map<string, History<Snapshot>>());
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const saveFailedRef = useRef(false);
  /** Diagrams whose last write failed: their history in memory is newer than the stored text. */
  const unsavedRef = useRef(new Set<string>());
  /** Diagrams deleted in this page: a late save must not bring them back. */
  const deletedRef = useRef(new Set<string>());

  const setSession = useCallback((next: Session | ((s: Session) => Session)) => {
    setSessionState((s) => {
      const value = typeof next === "function" ? next(s) : next;
      sessionRef.current = value;
      return value;
    });
  }, []);

  const changeIndex = useCallback((change: (index: DiagramIndex) => DiagramIndex) => {
    const next = updateIndex(indexRef.current, change);
    indexRef.current = next;
    setIndexState(next);
  }, []);

  const reportSaveFailure = useCallback(() => {
    if (saveFailedRef.current) return;
    saveFailedRef.current = true;
    optionsRef.current.onSaveFailed?.();
  }, []);

  /** Write a diagram if it changed since the last save, and update its entry. */
  const saveSession = useCallback(
    (s: Session) => {
      const snapshot = s.history.present;
      if (deletedRef.current.has(s.id)) return;
      if (savedRef.current.id === s.id && savedRef.current.snapshot === snapshot) return;
      const textChanged = savedRef.current.id !== s.id || savedRef.current.snapshot?.text !== snapshot.text;
      if (saveDiagram(s.id, snapshot)) {
        savedRef.current = { id: s.id, snapshot };
        unsavedRef.current.delete(s.id);
      } else {
        unsavedRef.current.add(s.id);
        reportSaveFailure();
      }
      changeIndex((i) => {
        const previous = i.entries.find((e) => e.id === s.id);
        if (previous && !textChanged) return upsertEntry(i, { ...previous, updatedAt: Date.now() });
        return upsertEntry(i, createEntry(s.id, snapshot.text, previous));
      });
    },
    [changeIndex, reportSaveFailure],
  );

  const flush = useCallback(() => saveSession(sessionRef.current), [saveSession]);

  /** Show a diagram without saving the open one first. */
  const openSession = useCallback(
    (id: string, snapshot: Snapshot) => {
      const current = sessionRef.current;
      if (!deletedRef.current.has(current.id)) historiesRef.current.set(current.id, current.history);
      const kept = historiesRef.current.get(id);
      const next = kept && (kept.present.text === snapshot.text || unsavedRef.current.has(id)) ? { id, history: kept } : createSession(id, snapshot);
      // A diagram whose last write failed is written again on the next save.
      savedRef.current = { id, snapshot: unsavedRef.current.has(id) ? null : next.history.present };
      lastTypingRef.current = 0;
      setSession(next);
      changeIndex((i) => setActiveId(i, id));
    },
    [changeIndex, setSession],
  );

  const switchTo = useCallback(
    (id: string) => {
      if (id === sessionRef.current.id) return true;
      flush();
      const stored = loadDiagram(id);
      const kept = historiesRef.current.get(id);
      const unsaved = kept && unsavedRef.current.has(id) ? kept.present : null;
      if (!stored && !unsaved) {
        changeIndex((i) => removeEntry(i, id));
        return false;
      }
      openSession(id, unsaved ?? stored!);
      return true;
    },
    [changeIndex, flush, openSession],
  );

  const create = useCallback(
    (text: string, name?: string) => {
      flush();
      const id = createDiagramId();
      const snapshot = { text, positions: completePositions(null, text, {}) };
      if (!saveDiagram(id, snapshot)) reportSaveFailure();
      const entry = createEntry(id, text, undefined);
      const chosen = name?.trim();
      changeIndex((i) => upsertEntry(i, chosen ? { ...entry, name: chosen, renamed: true } : entry));
      historiesRef.current.delete(id);
      openSession(id, snapshot);
    },
    [changeIndex, flush, openSession, reportSaveFailure],
  );

  const rename = useCallback(
    (id: string, name: string) => {
      const chosen = name.trim();
      const text = id === sessionRef.current.id ? sessionRef.current.history.present.text : loadDiagram(id)?.text;
      changeIndex((i) => {
        const previous = i.entries.find((e) => e.id === id);
        if (!previous) return i;
        if (chosen) return upsertEntry(i, { ...previous, name: chosen, renamed: true });
        return upsertEntry(i, { ...previous, name: text === undefined ? previous.name : createEntry(id, text, undefined).name, renamed: false });
      });
    },
    [changeIndex],
  );

  const remove = useCallback(
    (id: string) => {
      deletedRef.current.add(id);
      removeDiagram(id);
      historiesRef.current.delete(id);
      changeIndex((i) => removeEntry(i, id));
      if (id !== sessionRef.current.id) return;
      for (const entry of sortEntries(indexRef.current.entries)) {
        const stored = loadDiagram(entry.id);
        if (!stored) continue;
        openSession(entry.id, stored);
        return;
      }
      create(optionsRef.current.emptyText ?? "classDiagram\n");
    },
    [changeIndex, create, openSession],
  );

  const { history } = session;
  const { text, positions } = history.present;

  const setTextFromEditor = useCallback(
    (nextText: string) => {
      // Decide outside the updater: React may run updaters twice (StrictMode).
      const now = Date.now();
      const coalesce = now - lastTypingRef.current < TYPING_COALESCE_MS;
      lastTypingRef.current = now;
      setSession((s) => {
        const h = s.history;
        if (nextText === h.present.text) return s;
        const snapshot = { text: nextText, positions: completePositions(h.present, nextText, h.present.positions) };
        return { id: s.id, history: coalesce && h.past.length > 0 ? replacePresent(h, snapshot) : pushHistory(h, snapshot) };
      });
    },
    [setSession],
  );

  const commit = useCallback(
    (nextText: string, nextPositions?: Positions) => {
      lastTypingRef.current = 0;
      setSession((s) => {
        const h = s.history;
        const base = nextPositions ?? h.present.positions;
        const snapshot = { text: nextText, positions: completePositions(h.present, nextText, base) };
        if (snapshot.text === h.present.text && snapshot.positions === h.present.positions) return s;
        return { id: s.id, history: pushHistory(h, snapshot) };
      });
    },
    [setSession],
  );

  const commitPositions = useCallback(
    (nextPositions: Positions) => {
      lastTypingRef.current = 0;
      setSession((s) => ({ id: s.id, history: pushHistory(s.history, { text: s.history.present.text, positions: nextPositions }) }));
    },
    [setSession],
  );

  const undo = useCallback(() => {
    lastTypingRef.current = 0;
    setSession((s) => ({ id: s.id, history: undoHistory(s.history) }));
  }, [setSession]);
  const redo = useCallback(() => {
    lastTypingRef.current = 0;
    setSession((s) => ({ id: s.id, history: redoHistory(s.history) }));
  }, [setSession]);

  // Autosave shortly after each change, under the id that belongs to the snapshot.
  useEffect(() => {
    const timer = setTimeout(() => saveSession(session), 250);
    return () => clearTimeout(timer);
  }, [session, saveSession]);

  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [flush]);

  // Diagrams created, renamed or deleted in another tab show up in the list.
  useEffect(() => {
    const onStorage = (event: StorageEvent): void => {
      if (event.key !== INDEX_KEY) return;
      const stored = loadIndex();
      if (!stored) return;
      indexRef.current = stored;
      setIndexState(stored);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const entries = useMemo(() => {
    const sorted = sortEntries(index.entries);
    // The open diagram is always listed, even if another tab deleted it (its next save adds it again).
    return sorted.some((e) => e.id === session.id) ? sorted : [createEntry(session.id, text, undefined), ...sorted];
  }, [index.entries, session.id, text]);

  return {
    id: session.id,
    entries,
    text,
    positions,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    setTextFromEditor,
    commit,
    commitPositions,
    undo,
    redo,
    flush,
    switchTo,
    create,
    rename,
    remove,
  };
}
