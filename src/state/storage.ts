/**
 * Persistence in localStorage. Everything stays on this device.
 *
 * Keys (versioned so a future format can migrate):
 * - `uml-editor:doc:v1`   → { text, positions }
 * - `uml-editor:view:v1`  → { x, y, zoom } of the canvas
 * - `uml-editor:ui:v1`    → { editorWidth } (split position)
 */
import type { Positions } from "../layout/layout";

export const DOC_KEY = "uml-editor:doc:v1";
export const VIEW_KEY = "uml-editor:view:v1";
export const UI_KEY = "uml-editor:ui:v1";

export interface StoredDocument {
  text: string;
  positions: Positions;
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

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or disabled (private mode): the app keeps working in memory.
  }
}

function checkPoint(value: unknown): value is { x: number; y: number } {
  const p = value as { x?: unknown; y?: unknown } | null;
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
}

export function loadDocument(): StoredDocument | null {
  const data = readJson(DOC_KEY) as { text?: unknown; positions?: Record<string, unknown> } | null;
  if (!data || typeof data.text !== "string") return null;
  const positions: Positions = {};
  for (const [id, p] of Object.entries(data.positions ?? {})) if (checkPoint(p)) positions[id] = { x: p.x, y: p.y };
  return { text: data.text, positions };
}

export function saveDocument(doc: StoredDocument): void {
  writeJson(DOC_KEY, doc);
}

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
