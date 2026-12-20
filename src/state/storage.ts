/**
 * Persistence in localStorage. Everything stays on this device.
 *
 * Keys (versioned so a future format can migrate):
 * - `uml-editor:diagrams:v1`     → { activeId, entries: [{ id, name, renamed, kind, updatedAt }] }:
 *                                  the list of saved diagrams and the one to open on the next start
 * - `uml-editor:diagram:<id>`    → { text, positions } of one diagram (one key each, so an autosave
 *                                  writes only the diagram that changed)
 * - `uml-editor:view:v1`         → { x, y, zoom } of the canvas
 * - `uml-editor:ui:v1`           → { editorWidth } (split position)
 * - `uml-editor:doc:v1`          → { text, positions }: the single diagram of versions before the
 *                                  list; moved into the list on the first start and then removed
 */
import type { DiagramKind } from "../common/source";
import type { Positions } from "../layout/layout";

export const INDEX_KEY = "uml-editor:diagrams:v1";
export const DIAGRAM_KEY_PREFIX = "uml-editor:diagram:";
export const LEGACY_DOC_KEY = "uml-editor:doc:v1";
export const VIEW_KEY = "uml-editor:view:v1";
export const UI_KEY = "uml-editor:ui:v1";

export interface StoredDocument {
  text: string;
  positions: Positions;
}

/** One saved diagram in the list. */
export interface DiagramEntry {
  id: string;
  /** Shown in the list: derived from the content, or chosen by the user. */
  name: string;
  /** The user chose the name; it no longer follows the content. */
  renamed: boolean;
  kind: DiagramKind;
  /** Milliseconds since the epoch of the last saved change. */
  updatedAt: number;
}

export interface DiagramIndex {
  /** The diagram to open on the next start. */
  activeId: string | null;
  entries: DiagramEntry[];
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface UiSettings {
  editorWidth: number;
}

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** False when the storage is full or disabled (private mode): the app then keeps working in memory. */
function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing to do: the key stays.
  }
}

function checkPoint(value: unknown): value is { x: number; y: number } {
  const p = value as { x?: unknown; y?: unknown } | null;
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
}

function parseStoredDocument(data: unknown): StoredDocument | null {
  const doc = data as { text?: unknown; positions?: Record<string, unknown> } | null;
  if (!doc || typeof doc.text !== "string") return null;
  const positions: Positions = {};
  const stored = typeof doc.positions === "object" && doc.positions ? doc.positions : {};
  for (const [id, p] of Object.entries(stored)) if (checkPoint(p)) positions[id] = { x: p.x, y: p.y };
  return { text: doc.text, positions };
}

/* ------------------------------------------------------------------ */
/* Diagrams                                                            */
/* ------------------------------------------------------------------ */

export function getDiagramKey(id: string): string {
  return DIAGRAM_KEY_PREFIX + id;
}

export function loadDiagram(id: string): StoredDocument | null {
  return parseStoredDocument(readJson(getDiagramKey(id)));
}

export function saveDiagram(id: string, doc: StoredDocument): boolean {
  return writeJson(getDiagramKey(id), doc);
}

export function removeDiagram(id: string): void {
  removeKey(getDiagramKey(id));
}

/** Ids of all diagrams in storage, whether the index lists them or not. */
export function listStoredDiagramIds(): string[] {
  const ids: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(DIAGRAM_KEY_PREFIX)) ids.push(key.slice(DIAGRAM_KEY_PREFIX.length));
    }
  } catch {
    // Storage disabled: there is nothing stored.
  }
  return ids;
}

function checkKind(value: unknown): value is DiagramKind {
  return value === "class" || value === "sequence" || value === "state" || value === "gantt";
}

/** The stored index, keeping only well-formed entries; null if there is none. */
export function loadIndex(): DiagramIndex | null {
  const data = readJson(INDEX_KEY) as { activeId?: unknown; entries?: unknown } | null;
  if (!data || !Array.isArray(data.entries)) return null;
  const entries: DiagramEntry[] = [];
  const seen = new Set<string>();
  for (const raw of data.entries as Record<string, unknown>[]) {
    if (!raw || typeof raw.id !== "string" || !raw.id || seen.has(raw.id)) continue;
    seen.add(raw.id);
    entries.push({
      id: raw.id,
      name: typeof raw.name === "string" ? raw.name : "",
      renamed: raw.renamed === true,
      kind: checkKind(raw.kind) ? raw.kind : "class",
      updatedAt: Number.isFinite(raw.updatedAt) ? (raw.updatedAt as number) : 0,
    });
  }
  return { activeId: typeof data.activeId === "string" ? data.activeId : null, entries };
}

export function saveIndex(index: DiagramIndex): boolean {
  return writeJson(INDEX_KEY, index);
}

/** The single diagram saved by versions before the list. */
export function loadLegacyDocument(): StoredDocument | null {
  return parseStoredDocument(readJson(LEGACY_DOC_KEY));
}

export function removeLegacyDocument(): void {
  removeKey(LEGACY_DOC_KEY);
}

/* ------------------------------------------------------------------ */
/* View and UI                                                         */
/* ------------------------------------------------------------------ */

export function loadViewport(): Viewport | null {
  const v = readJson(VIEW_KEY) as Partial<Viewport> | null;
  const zoom = Number(v?.zoom);
  if (!v || !checkPoint(v)) return null;
  if (!Number.isFinite(zoom) || zoom <= 0) return null;
  return { x: v.x, y: v.y, zoom };
}

export function saveViewport(viewport: Viewport): void {
  writeJson(VIEW_KEY, viewport);
}

export function loadUiSettings(): UiSettings {
  const v = readJson(UI_KEY) as Partial<UiSettings> | null;
  return { editorWidth: v && Number.isFinite(v.editorWidth) ? v.editorWidth! : 0.38 };
}

export function saveUiSettings(settings: UiSettings): void {
  writeJson(UI_KEY, settings);
}
