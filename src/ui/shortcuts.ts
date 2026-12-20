/**
 * The one table of keyboard shortcuts. Key handling and the help dialog both
 * read it, so the list shown to users cannot drift from what the app does.
 */

export type ShortcutId =
  | "undo"
  | "redo"
  | "save-source"
  | "export-svg"
  | "open"
  | "add-class"
  | "edit"
  | "delete"
  | "move"
  | "auto-layout"
  | "fit"
  | "zoom-in"
  | "zoom-out"
  | "escape"
  | "focus-text"
  | "focus-diagram"
  | "help";

export interface Shortcut {
  id: ShortcutId;
  /** Key combinations; `Mod` is Ctrl, or ⌘ on Apple devices. */
  combos: string[][];
  label: string;
  /** `global` works everywhere; `diagram` only when focus is not in a text field. */
  scope: "global" | "diagram";
  group: "File" | "Edit" | "Diagram" | "View" | "App";
}

export const SHORTCUTS: Shortcut[] = [
  { id: "undo", combos: [["Mod", "Z"]], label: "Undo", scope: "global", group: "Edit" },
  { id: "redo", combos: [["Mod", "Shift", "Z"], ["Mod", "Y"]], label: "Redo", scope: "global", group: "Edit" },
  { id: "open", combos: [["Mod", "O"]], label: "Open a Mermaid or text file", scope: "global", group: "File" },
  { id: "save-source", combos: [["Mod", "S"]], label: "Download the text (.mmd)", scope: "global", group: "File" },
  { id: "export-svg", combos: [["Mod", "Shift", "S"]], label: "Download the diagram as SVG", scope: "global", group: "File" },
  { id: "add-class", combos: [["N"]], label: "Add a class, participant, state or task", scope: "diagram", group: "Diagram" },
  { id: "edit", combos: [["Enter"]], label: "Edit the selection in place (name, message, label or note)", scope: "diagram", group: "Diagram" },
  { id: "delete", combos: [["Delete"], ["Backspace"]], label: "Delete the selection", scope: "diagram", group: "Diagram" },
  { id: "move", combos: [["Arrow keys"], ["Shift", "Arrow keys"]], label: "Move the selection (Shift: farther); in sequence diagrams, reorder participants and messages; in Gantt charts, move a task by one step of its date format, usually a day (Shift: a week), or reorder it (↑/↓)", scope: "diagram", group: "Diagram" },
  { id: "auto-layout", combos: [["L"]], label: "Arrange everything automatically (class and state diagrams)", scope: "diagram", group: "Diagram" },
  { id: "escape", combos: [["Esc"]], label: "Clear the selection or cancel", scope: "diagram", group: "Diagram" },
  { id: "fit", combos: [["F"]], label: "Zoom to fit", scope: "diagram", group: "View" },
  { id: "zoom-in", combos: [["+"]], label: "Zoom in", scope: "diagram", group: "View" },
  { id: "zoom-out", combos: [["-"]], label: "Zoom out", scope: "diagram", group: "View" },
  { id: "focus-text", combos: [["Alt", "1"]], label: "Go to the text", scope: "global", group: "View" },
  { id: "focus-diagram", combos: [["Alt", "2"]], label: "Go to the diagram", scope: "global", group: "View" },
  { id: "help", combos: [["?"]], label: "Show help", scope: "diagram", group: "App" },
];

export const IS_APPLE = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

/** Human-readable key name for this platform. */
export function formatKey(key: string): string {
  if (key === "Mod") return IS_APPLE ? "⌘" : "Ctrl";
  if (key === "Shift") return IS_APPLE ? "⇧" : "Shift";
  if (key === "Alt") return IS_APPLE ? "⌥" : "Alt";
  return key;
}

function checkComboMatches(combo: string[], event: KeyboardEvent): boolean {
  const mod = IS_APPLE ? event.metaKey : event.ctrlKey;
  const wantsMod = combo.includes("Mod");
  const wantsShift = combo.includes("Shift");
  const wantsAlt = combo.includes("Alt");
  const key = combo.find((k) => k !== "Mod" && k !== "Shift" && k !== "Alt")!;
  if (wantsMod !== mod || wantsAlt !== event.altKey) return false;
  if (key === "Arrow keys") return event.key.startsWith("Arrow") && wantsShift === event.shiftKey;
  // Printable symbols depend on the layout's Shift state; don't check Shift for them.
  if (key === "?" || key === "+" || key === "-") return event.key === key || (key === "+" && event.key === "=" && !wantsMod);
  if (wantsShift !== event.shiftKey) return false;
  if (key === "Esc") return event.key === "Escape";
  if (/^\d$/.test(key)) return event.code === `Digit${key}` || event.key === key;
  return event.key.toLowerCase() === key.toLowerCase();
}

/** The shortcut a key event triggers, or null. `inTextField` disables diagram-scope shortcuts. */
export function findShortcut(event: KeyboardEvent, inTextField: boolean): Shortcut | null {
  for (const shortcut of SHORTCUTS) {
    if (shortcut.scope === "diagram" && inTextField) continue;
    if (shortcut.combos.some((combo) => checkComboMatches(combo, event))) return shortcut;
  }
  return null;
}

/** Whether keyboard focus is in something that takes text input. */
export function checkTextFieldFocused(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file"].includes(type);
  }
  return !!el.closest?.(".cm-editor");
}
