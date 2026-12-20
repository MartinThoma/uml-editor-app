/**
 * What the app shell needs from the diagram pane of each diagram type, and
 * helpers the panes share.
 */
import { useCallback, useRef, type RefObject } from "react";
import type { DiagramCanvasHandle } from "../canvas/DiagramCanvas";
import type { Positions } from "../layout/layout";
import type { DocumentApi } from "../state/document";
import type { Viewport } from "../state/storage";

/** Actions the keyboard shortcuts trigger in the active pane. */
export interface PaneHandle {
  /** `N`: add the main kind of shape (class, participant, state). */
  addShape: () => void;
  /** Enter: edit the selection in place or focus its inspector. Returns whether there was something to edit. */
  editSelection: () => boolean;
  /** Returns whether something was deleted. */
  deleteSelection: () => boolean;
  /** Arrow keys (`dx`, `dy` in pixels, larger with Shift). Returns whether the key was used. */
  moveSelection: (dx: number, dy: number) => boolean;
  /** `L`: arrange automatically (where the diagram type has free positions). */
  arrange: () => void;
  clearSelection: () => void;
}

export interface PaneProps {
  doc: DocumentApi;
  narrow: boolean;
  viewport: Viewport | null;
  canvasRef: RefObject<DiagramCanvasHandle | null>;
  onViewportChange: (viewport: Viewport) => void;
  showToast: (message: string) => void;
  showInText: (from: number, to: number) => void;
  /** On phones, switch to the diagram tab. */
  showDiagram: () => void;
}

/**
 * Apply a text edit computed from the latest text and its parse, as one undo
 * step; returns the parse of the new text.
 */
export function useTextEdit<D>(doc: DocumentApi, parse: (text: string) => D) {
  const textRef = useRef(doc.text);
  textRef.current = doc.text;
  return useCallback(
    (change: (text: string, diagram: D) => string, positions?: Positions): D => {
      const current = textRef.current;
      const next = change(current, parse(current));
      if (next !== current || positions) doc.commit(next, positions);
      textRef.current = next;
      return parse(next);
    },
    [doc, parse],
  );
}

/** The element under a DOM target that carries one of the `data-*` attributes, as a selection. */
export function findDataTarget(element: Element, attributes: Record<string, string>): { type: string; id: string } | null {
  const selector = Object.keys(attributes)
    .map((a) => `[${a}]`)
    .join(",");
  const el = element.closest?.(selector);
  if (!el) return null;
  for (const [attribute, type] of Object.entries(attributes)) {
    const id = el.getAttribute(attribute);
    if (id !== null) return { type, id };
  }
  return null;
}
