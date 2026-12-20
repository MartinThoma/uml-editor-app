/**
 * The list of saved diagrams: names derived from the content, changes to the
 * index, and the first start (including the move from the single diagram of
 * older versions). The functions on `DiagramIndex` are pure; `updateIndex`
 * and `openLibrary` read and write storage.
 */
import { detectDiagramKind, type DiagramKind } from "../common/source";
import { parseGanttDiagram } from "../gantt/parser";
import { parseSequenceDiagram } from "../sequence/parser";
import { parseStateDiagram } from "../statechart/parser";
import { parseDiagram } from "../uml/parser";
import {
  listStoredDiagramIds,
  loadDiagram,
  loadIndex,
  loadLegacyDocument,
  removeLegacyDocument,
  saveDiagram,
  saveIndex,
  type DiagramEntry,
  type DiagramIndex,
  type StoredDocument,
} from "./storage";

export const UNTITLED = "Untitled";

export function createDiagramId(): string {
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${random}`;
}

/**
 * The type and a name for the list: a sequence diagram's or Gantt chart's
 * title (or its first participants or task), the first class, or the state
 * the diagram starts in.
 */
export function describeDiagram(text: string): { kind: DiagramKind; name: string } {
  const kind = detectDiagramKind(text);
  if (kind === "sequence") {
    const diagram = parseSequenceDiagram(text);
    const participants = diagram.participants.slice(0, 3).map((p) => p.label ?? p.id);
    return { kind, name: diagram.title || participants.join(", ") || UNTITLED };
  }
  if (kind === "gantt") {
    const diagram = parseGanttDiagram(text);
    return { kind, name: diagram.title || diagram.tasks[0]?.name || diagram.sections[0]?.name || UNTITLED };
  }
  if (kind === "state") {
    const diagram = parseStateDiagram(text);
    const states = diagram.states.filter((s) => s.kind !== "start" && s.kind !== "end");
    const initialKey = diagram.transitions.find((t) => t.from === "[*]start")?.to;
    const initial = states.find((s) => s.key === initialKey) ?? states[0];
    return { kind, name: initial ? (initial.label ?? initial.name) : UNTITLED };
  }
  return { kind, name: parseDiagram(text).classes[0]?.name ?? UNTITLED };
}

/** The entry of a diagram after its text changed: a chosen name stays. */
export function createEntry(id: string, text: string, previous: DiagramEntry | undefined, now = Date.now()): DiagramEntry {
  const { kind, name } = describeDiagram(text);
  const renamed = previous?.renamed ?? false;
  return { id, kind, name: renamed ? previous!.name : name, renamed, updatedAt: now };
}

/** Newest first; of two saved in the same millisecond, the one added to the list later. */
export function sortEntries(entries: DiagramEntry[]): DiagramEntry[] {
  return [...entries].reverse().sort((a, b) => b.updatedAt - a.updatedAt);
}

export function upsertEntry(index: DiagramIndex, entry: DiagramEntry): DiagramIndex {
  const exists = index.entries.some((e) => e.id === entry.id);
  return { ...index, entries: exists ? index.entries.map((e) => (e.id === entry.id ? entry : e)) : [...index.entries, entry] };
}

export function removeEntry(index: DiagramIndex, id: string): DiagramIndex {
  return { activeId: index.activeId === id ? null : index.activeId, entries: index.entries.filter((e) => e.id !== id) };
}

export function setActiveId(index: DiagramIndex, id: string): DiagramIndex {
  return { ...index, activeId: id };
}

/**
 * Apply a change to the index as it is stored now (another tab may have
 * added or removed diagrams), falling back to the copy in memory when the
 * storage cannot be read. Returns the new index, saved if possible.
 */
export function updateIndex(current: DiagramIndex, change: (index: DiagramIndex) => DiagramIndex): DiagramIndex {
  const next = change(loadIndex() ?? current);
  saveIndex(next);
  return next;
}

/**
 * The index with an entry for every stored diagram: entries whose diagram is
 * gone are dropped, and diagrams without an entry (an index write that
 * failed) get one again, so no saved diagram becomes unreachable.
 */
function reconcileIndex(index: DiagramIndex, storedIds: string[]): DiagramIndex {
  const stored = new Set(storedIds);
  const entries = index.entries.filter((e) => stored.has(e.id));
  for (const id of storedIds) {
    if (entries.some((e) => e.id === id)) continue;
    const doc = loadDiagram(id);
    if (doc) entries.push(createEntry(id, doc.text, undefined, 0));
  }
  return { activeId: index.activeId, entries };
}

export interface OpenedLibrary {
  index: DiagramIndex;
  id: string;
  doc: StoredDocument;
}

/**
 * Load the list and the diagram to show. On the first start this moves the
 * diagram of older versions into the list (removing the old key only once
 * both new keys are written), or starts with `sample`.
 */
export function openLibrary(sample: string): OpenedLibrary {
  const storedIds = listStoredDiagramIds();
  const stored = loadIndex();
  let index = reconcileIndex(stored ?? { activeId: null, entries: [] }, storedIds);

  if (index.entries.length === 0) {
    const legacy = loadLegacyDocument();
    const doc = legacy ?? { text: sample, positions: {} };
    const id = createDiagramId();
    index = { activeId: id, entries: [createEntry(id, doc.text, undefined)] };
    const saved = saveDiagram(id, doc) && saveIndex(index);
    if (legacy && saved) removeLegacyDocument();
    return { index, id, doc };
  }

  const candidates = [index.entries.find((e) => e.id === index.activeId), ...sortEntries(index.entries)];
  for (const entry of candidates) {
    const doc = entry && loadDiagram(entry.id);
    if (!entry || !doc) continue;
    index = setActiveId(index, entry.id);
    if (stored === null || JSON.stringify(stored) !== JSON.stringify(index)) saveIndex(index);
    return { index, id: entry.id, doc };
  }
  // Unreachable in practice: reconcileIndex keeps only entries with a stored diagram.
  const id = createDiagramId();
  const doc = { text: sample, positions: {} };
  index = { activeId: id, entries: [createEntry(id, sample, undefined)] };
  saveDiagram(id, doc);
  saveIndex(index);
  return { index, id, doc };
}
