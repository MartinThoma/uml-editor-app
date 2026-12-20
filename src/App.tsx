import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DiagramCanvasHandle } from "./canvas/DiagramCanvas";
import { NEW_DIAGRAM_TEXT } from "./common/samples";
import { DIAGRAM_HEADERS, detectDiagramKind, type DiagramKind } from "./common/source";
import { listRowTasks, type GanttDiagram } from "./gantt/model";
import { parseGanttDiagram } from "./gantt/parser";
import { TextEditor, type TextEditorHandle } from "./editor/TextEditor";
import { createFileStem, createPngBlob, createSvgExport, downloadBlob } from "./export/exportDiagram";
import { ClassPane } from "./panes/ClassPane";
import { GanttPane } from "./panes/GanttPane";
import { SequencePane } from "./panes/SequencePane";
import type { PaneHandle, PaneProps } from "./panes/shared";
import { StatePane } from "./panes/StatePane";
import { startAutoUpdate, type AutoUpdateController, type UpdateCheckResult } from "./pwa/autoUpdate";
import { parseSequenceDiagram } from "./sequence/parser";
import type { SequenceDiagram } from "./sequence/model";
import { useDocument } from "./state/document";
import { loadUiSettings, loadViewport, saveUiSettings, saveViewport, type DiagramEntry, type Viewport } from "./state/storage";
import type { StateDiagram } from "./statechart/model";
import { parseStateDiagram } from "./statechart/parser";
import { HelpDialog } from "./ui/HelpDialog";
import {
  AppMark,
  IconChevronDown,
  IconDiagrams,
  IconDownload,
  IconFile,
  IconFit,
  IconFolder,
  IconInstall,
  IconPencil,
  IconRedo,
  IconTrash,
  IconUndo,
  IconZoomIn,
  IconZoomOut,
} from "./ui/icons";
import { checkTextFieldFocused, findShortcut, formatKey } from "./ui/shortcuts";
import { useDismiss } from "./ui/useDismiss";
import type { Diagram } from "./uml/model";
import { parseDiagram } from "./uml/parser";

const VERSION = __APP_VERSION__;

/** The text parsed as the diagram type its header names. */
type ParsedDiagram =
  | { kind: "class"; diagram: Diagram }
  | { kind: "sequence"; diagram: SequenceDiagram }
  | { kind: "state"; diagram: StateDiagram }
  | { kind: "gantt"; diagram: GanttDiagram };

function parseAnyDiagram(text: string): ParsedDiagram {
  const kind = detectDiagramKind(text);
  if (kind === "sequence") return { kind, diagram: parseSequenceDiagram(text) };
  if (kind === "state") return { kind, diagram: parseStateDiagram(text) };
  if (kind === "gantt") return { kind, diagram: parseGanttDiagram(text) };
  return { kind, diagram: parseDiagram(text) };
}

const KIND_NAMES: Record<DiagramKind, string> = { class: "class diagram", sequence: "sequence diagram", state: "state diagram", gantt: "Gantt chart" };

/** The title of a downloaded SVG; Gantt charts are no UML. */
const SVG_TITLES: Record<DiagramKind, string> = { class: "UML class diagram", sequence: "UML sequence diagram", state: "UML state diagram", gantt: "Gantt chart" };

function formatKindName(kind: DiagramKind): string {
  return KIND_NAMES[kind][0].toUpperCase() + KIND_NAMES[kind].slice(1);
}

function checkDiagramEmpty(parsed: ParsedDiagram): boolean {
  if (parsed.kind === "class") return parsed.diagram.classes.length === 0 && parsed.diagram.notes.length === 0;
  if (parsed.kind === "sequence") return parsed.diagram.participants.length === 0;
  if (parsed.kind === "gantt") return parsed.diagram.tasks.length === 0 && parsed.diagram.sections.length === 0;
  return parsed.diagram.states.length === 0;
}

function formatCount(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** The status bar summary when there are no problems. */
function createSummary(parsed: ParsedDiagram): string {
  if (parsed.kind === "class") return `${formatCount(parsed.diagram.classes.length, "class", "classes")} · ${formatCount(parsed.diagram.relations.length, "relation")}`;
  if (parsed.kind === "sequence") return `${formatCount(parsed.diagram.participants.length, "participant")} · ${formatCount(parsed.diagram.messages.length, "message")}`;
  if (parsed.kind === "gantt") return `${formatCount(listRowTasks(parsed.diagram).length, "task")} · ${formatCount(parsed.diagram.sections.length, "section")}`;
  const states = parsed.diagram.states.filter((s) => s.kind !== "start" && s.kind !== "end");
  return `${formatCount(states.length, "state")} · ${formatCount(parsed.diagram.transitions.length, "transition")}`;
}

/** File name stem and SVG title for downloads; a name the user chose is the file name. */
function getDownloadNames(parsed: ParsedDiagram, entry: DiagramEntry | undefined): { stem: string; title: string } {
  if (entry?.renamed) {
    const stem = entry.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (stem) return { stem, title: `${SVG_TITLES[parsed.kind]}: ${entry.name}` };
  }
  if (parsed.kind === "class") return { stem: createFileStem(parsed.diagram.classes[0]?.name), title: SVG_TITLES.class };
  if (parsed.kind === "sequence") {
    const title = parsed.diagram.title;
    return { stem: createFileStem(title ?? undefined, "sequence-diagram"), title: title ? `${SVG_TITLES.sequence}: ${title}` : SVG_TITLES.sequence };
  }
  if (parsed.kind === "gantt") {
    const title = parsed.diagram.title;
    return { stem: createFileStem(title ?? undefined, "gantt-chart"), title: title ? `${SVG_TITLES.gantt}: ${title}` : SVG_TITLES.gantt };
  }
  const first = parsed.diagram.states.find((s) => s.kind !== "start" && s.kind !== "end");
  return { stem: createFileStem(first?.name, "state-diagram"), title: SVG_TITLES.state };
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function useNarrowScreen(): boolean {
  const query = "(max-width: 760px)";
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const onChange = (): void => setNarrow(list.matches);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, []);
  return narrow;
}

function NewMenu({ onPick, onClose }: { onPick: (kind: DiagramKind) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose, "[data-new-toggle]");
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, []);
  return (
    <div ref={ref} className="menu" role="menu" aria-label="New diagram">
      {(["class", "sequence", "state", "gantt"] as const).map((kind) => (
        <button key={kind} type="button" role="menuitem" onClick={() => onPick(kind)}>
          <span>{formatKindName(kind)}</span>
          <span className="menu-hint">{DIAGRAM_HEADERS[kind]}</span>
        </button>
      ))}
    </div>
  );
}

/** "just now", "5 min ago", "3 h ago", otherwise the date. */
function formatAge(time: number, now = Date.now()): string {
  if (!time) return "";
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(time).toLocaleDateString();
}

function RenameField({ name, onDone, onDraft }: { name: string; onDone: (name: string | null) => void; onDraft: (name: string) => void }) {
  const [value, setValue] = useState(name);
  const doneRef = useRef(false);
  const finish = (result: string | null): void => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone(result);
  };
  return (
    <input
      className="field diagram-rename"
      aria-label="Diagram name"
      value={value}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setValue(e.target.value);
        onDraft(e.target.value);
      }}
      onBlur={() => finish(value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(value);
        if (e.key === "Escape") {
          // Cancel the rename only; the list stays open.
          e.stopPropagation();
          e.nativeEvent.stopImmediatePropagation();
          finish(null);
        }
      }}
    />
  );
}

function DiagramsMenu({
  entries,
  activeId,
  onOpen,
  onRename,
  onDelete,
  onClose,
}: {
  entries: DiagramEntry[];
  activeId: string;
  onOpen: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (entry: DiagramEntry) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  /** A name being typed. A click outside closes the list before the field can blur, so closing saves it. */
  const draftRef = useRef<{ id: string; name: string; original: string } | null>(null);
  useDismiss(ref, onClose, "[data-diagrams-toggle]");
  useEffect(
    () => () => {
      const draft = draftRef.current;
      draftRef.current = null;
      if (draft && draft.name !== draft.original) onRename(draft.id, draft.name);
    },
    // Only on closing: onRename is the document's stable rename.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>(".diagram-open[aria-current]")?.focus();
  }, []);
  return (
    <div ref={ref} className="menu diagrams-menu" role="dialog" aria-label="Saved diagrams">
      <ul className="diagram-list">
        {entries.map((entry) => {
          const active = entry.id === activeId;
          const meta = [formatKindName(entry.kind), formatAge(entry.updatedAt)].filter(Boolean).join(" · ");
          return (
            <li key={entry.id} className={`diagram-row${active ? " is-active" : ""}`}>
              {editing === entry.id ? (
                <RenameField
                  name={entry.name}
                  onDraft={(name) => (draftRef.current = { id: entry.id, name, original: entry.name })}
                  onDone={(name) => {
                    draftRef.current = null;
                    setEditing(null);
                    if (name !== null && name !== entry.name) onRename(entry.id, name);
                    requestAnimationFrame(() => ref.current?.querySelector<HTMLButtonElement>(`[data-rename="${entry.id}"]`)?.focus());
                  }}
                />
              ) : (
                <button type="button" className="diagram-open" aria-current={active ? "true" : undefined} onClick={() => onOpen(entry.id)}>
                  <span className="diagram-name">{entry.name}</span>
                  <span className="diagram-meta">{meta}</span>
                </button>
              )}
              <button type="button" className="icon-btn" data-rename={entry.id} aria-label={`Rename ${entry.name}`} title="Rename" onClick={() => setEditing(entry.id)}>
                <IconPencil />
              </button>
              <button type="button" className="icon-btn" aria-label={`Delete ${entry.name}`} title="Delete" onClick={() => onDelete(entry)}>
                <IconTrash />
              </button>
            </li>
          );
        })}
      </ul>
      <p className="menu-note">Saved in this browser only. Download a diagram to keep or share it.</p>
    </div>
  );
}

function DownloadMenu({ onPick, onClose }: { onPick: (kind: "svg" | "png" | "mmd") => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose, "[data-download-toggle]");
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, []);
  return (
    <div ref={ref} className="menu" role="menu" aria-label="Download">
      <button type="button" role="menuitem" onClick={() => onPick("svg")}>
        <span>SVG image</span>
        <span className="menu-hint">
          <kbd>{formatKey("Mod")}</kbd>
          <kbd>{formatKey("Shift")}</kbd>
          <kbd>S</kbd>
        </span>
      </button>
      <button type="button" role="menuitem" onClick={() => onPick("png")}>
        <span>PNG image</span>
        <span className="menu-hint">2× resolution</span>
      </button>
      <button type="button" role="menuitem" onClick={() => onPick("mmd")}>
        <span>Mermaid text (.mmd)</span>
        <span className="menu-hint">
          <kbd>{formatKey("Mod")}</kbd>
          <kbd>S</kbd>
        </span>
      </button>
    </div>
  );
}

const SAVE_FAILED_MESSAGE = "Your diagrams could not be saved: this browser's storage is full or turned off. Download them to keep them.";

export function App() {
  const [toast, setToast] = useState<string | null>(null);
  const doc = useDocument({ onSaveFailed: () => setToast(SAVE_FAILED_MESSAGE), emptyText: NEW_DIAGRAM_TEXT.class });
  const { text } = doc;
  const activeEntry = doc.entries.find((e) => e.id === doc.id);
  const parsed = useMemo(() => parseAnyDiagram(text), [text]);
  const { kind } = parsed;
  const narrow = useNarrowScreen();
  const [pane, setPane] = useState<"text" | "diagram">("diagram");
  const [helpOpen, setHelpOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [diagramsOpen, setDiagramsOpen] = useState(false);
  const [editorWidth, setEditorWidth] = useState(() => loadUiSettings().editorWidth);
  const [updateReady, setUpdateReady] = useState(false);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  // Each diagram keeps its viewport while the page is open; the one opened at start gets the saved one.
  // A diagram without a viewport is fitted into view.
  const viewportsRef = useRef<Map<string, Viewport> | null>(null);
  if (viewportsRef.current === null) {
    viewportsRef.current = new Map();
    const saved = loadViewport();
    if (saved) viewportsRef.current.set(doc.id, saved);
  }
  const docIdRef = useRef(doc.id);
  docIdRef.current = doc.id;
  const canvasRef = useRef<DiagramCanvasHandle>(null);
  const paneRef = useRef<PaneHandle>(null);
  const editorRef = useRef<TextEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const updaterRef = useRef<AutoUpdateController | null>(null);

  /* -------------------------------------------------------------- */
  /* Feedback                                                        */
  /* -------------------------------------------------------------- */

  const showToast = useCallback((message: string) => setToast(message), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  const showInText = useCallback(
    (from: number, to: number) => {
      if (narrow) setPane("text");
      requestAnimationFrame(() => editorRef.current?.reveal(from, to, true));
    },
    [narrow],
  );

  const showDiagram = useCallback(() => {
    if (narrow) setPane("diagram");
  }, [narrow]);

  /* -------------------------------------------------------------- */
  /* Files                                                           */
  /* -------------------------------------------------------------- */

  const download = useCallback(
    async (format: "svg" | "png" | "mmd") => {
      setDownloadOpen(false);
      const { stem, title } = getDownloadNames(parsed, activeEntry);
      if (format === "mmd") {
        downloadBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), `${stem}.mmd`);
        return;
      }
      const group = document.querySelector<SVGGElement>(".diagram-canvas [data-diagram]");
      if (!group || checkDiagramEmpty(parsed)) {
        showToast(`There is nothing to download yet: the ${KIND_NAMES[parsed.kind]} is empty.`);
        return;
      }
      try {
        const svg = await createSvgExport(group, title);
        if (format === "svg") downloadBlob(new Blob([svg.markup], { type: "image/svg+xml" }), `${stem}.svg`);
        else downloadBlob(await createPngBlob(svg, 2), `${stem}.png`);
      } catch (error) {
        showToast(`The download failed: ${(error as Error).message}`);
      }
    },
    [parsed, activeEntry, text, showToast],
  );

  const openFile = useCallback(
    async (file: File) => {
      const content = await file.text();
      const opened = parseAnyDiagram(content);
      if (checkDiagramEmpty(opened) && !confirm(`${file.name} contains no ${KIND_NAMES[opened.kind]}. Open it anyway?`)) return;
      doc.create(content, file.name.replace(/\.[^.]+$/, ""));
      showToast(`Opened ${file.name} as a new diagram. The previous one is under Diagrams.`);
    },
    [doc, showToast],
  );

  const startNewDiagram = useCallback(
    (newKind: DiagramKind) => {
      setNewOpen(false);
      doc.create(NEW_DIAGRAM_TEXT[newKind]);
      showToast(`Started a new ${KIND_NAMES[newKind]}. The previous one is under Diagrams.`);
    },
    [doc, showToast],
  );

  const openDiagram = useCallback(
    (id: string) => {
      setDiagramsOpen(false);
      if (!doc.switchTo(id)) showToast("That diagram is no longer saved; it was probably deleted in another tab.");
    },
    [doc, showToast],
  );

  const deleteDiagram = useCallback(
    (entry: DiagramEntry) => {
      if (!confirm(`Delete "${entry.name}"? This cannot be undone.`)) return;
      viewportsRef.current!.delete(entry.id);
      doc.remove(entry.id);
    },
    [doc],
  );

  /* -------------------------------------------------------------- */
  /* Keyboard                                                        */
  /* -------------------------------------------------------------- */

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return;
      if (document.querySelector("dialog[open]") && !(event.key === "Escape")) return;
      const inField = checkTextFieldFocused(event.target);
      const shortcut = findShortcut(event, inField);
      if (!shortcut) return;
      // Focused buttons and links keep their own Enter, Space, arrow and Backspace behavior.
      const onControl = !!(event.target as Element).closest?.("button, a[href]");
      if (onControl && (shortcut.id === "edit" || shortcut.id === "move" || shortcut.id === "delete")) return;
      // Inspector inputs handle their own Escape; don't also clear the selection.
      if (shortcut.id === "escape" && inField) return;
      const run = (action: () => void): void => {
        event.preventDefault();
        action();
      };
      const pane = paneRef.current;
      switch (shortcut.id) {
        case "undo":
          // Inside inspector fields, keep the browser's own field undo.
          if (inField && !(event.target as Element).closest?.(".cm-editor")) return;
          return run(doc.undo);
        case "redo":
          if (inField && !(event.target as Element).closest?.(".cm-editor")) return;
          return run(doc.redo);
        case "open":
          return run(() => fileInputRef.current?.click());
        case "save-source":
          return run(() => void download("mmd"));
        case "export-svg":
          return run(() => void download("svg"));
        case "add-class":
          return run(() => pane?.addShape());
        case "edit":
          if (pane?.editSelection()) event.preventDefault();
          return;
        case "delete":
          if (pane?.deleteSelection()) event.preventDefault();
          return;
        case "move": {
          const step = event.shiftKey ? 40 : 8;
          const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
          if (delta && pane?.moveSelection(delta[0], delta[1])) event.preventDefault();
          return;
        }
        case "auto-layout":
          return run(() => pane?.arrange());
        case "fit":
          return run(() => canvasRef.current?.fit());
        case "zoom-in":
          return run(() => canvasRef.current?.zoomBy(1.2));
        case "zoom-out":
          return run(() => canvasRef.current?.zoomBy(1 / 1.2));
        case "escape":
          if (helpOpen || downloadOpen || newOpen || diagramsOpen) return;
          return run(() => pane?.clearSelection());
        case "focus-text":
          return run(() => {
            if (narrow) setPane("text");
            requestAnimationFrame(() => editorRef.current?.focus());
          });
        case "focus-diagram":
          return run(() => {
            if (narrow) setPane("diagram");
            requestAnimationFrame(() => canvasRef.current?.focus());
          });
        case "help":
          return run(() => setHelpOpen(true));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [doc, download, helpOpen, downloadOpen, newOpen, diagramsOpen, narrow]);

  /* -------------------------------------------------------------- */
  /* Updates and installation                                        */
  /* -------------------------------------------------------------- */

  useEffect(() => {
    const controller = startAutoUpdate({
      version: VERSION,
      onUpdateReady: () => setUpdateReady(true),
      onBeforeReload: () => doc.flush(),
    });
    updaterRef.current = controller;
    return () => controller.dispose();
    // The updater lives for the whole session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const checkForUpdates = useCallback(() => updaterRef.current?.checkNow() ?? Promise.resolve<UpdateCheckResult>("unavailable"), []);

  useEffect(() => {
    const onPrompt = (event: Event): void => {
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
    };
    const onInstalled = (): void => setInstallEvent(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  /* -------------------------------------------------------------- */
  /* Layout: split pane                                              */
  /* -------------------------------------------------------------- */

  const viewportTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onViewportChange = useCallback((v: Viewport) => {
    viewportsRef.current!.set(docIdRef.current, v);
    if (viewportTimer.current) clearTimeout(viewportTimer.current);
    viewportTimer.current = setTimeout(() => saveViewport(v), 300);
  }, []);

  const startResize = (event: React.PointerEvent<HTMLDivElement>): void => {
    const main = (event.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    const resizeTo = (e: PointerEvent): void => setEditorWidth(Math.min(0.7, Math.max(0.18, (e.clientX - main.left) / main.width)));
    const stopResize = (): void => {
      window.removeEventListener("pointermove", resizeTo);
      window.removeEventListener("pointerup", stopResize);
      setEditorWidth((w) => {
        saveUiSettings({ editorWidth: w });
        return w;
      });
    };
    window.addEventListener("pointermove", resizeTo);
    window.addEventListener("pointerup", stopResize);
  };

  /* -------------------------------------------------------------- */
  /* Render                                                          */
  /* -------------------------------------------------------------- */

  const { diagnostics } = parsed.diagram;
  const errors = diagnostics.filter((d) => d.severity === "error");
  const warnings = diagnostics.filter((d) => d.severity === "warning");
  const firstProblem = errors[0] ?? warnings[0];
  const paneProps: PaneProps = {
    doc,
    narrow,
    viewport: viewportsRef.current.get(doc.id) ?? null,
    canvasRef,
    onViewportChange,
    showToast,
    showInText,
    showDiagram,
  };
  const getLineNumber = (offset: number): number => text.slice(0, offset).split("\n").length;

  return (
    <div className={`app${narrow ? " is-narrow" : ""}`}>
      <header className="topbar">
        <div className="brand">
          <AppMark />
          <span className="brand-name">UML Editor</span>
        </div>
        <nav className="toolbar" aria-label="File and history">
          <div className="menu-anchor">
            <button
              type="button"
              className="btn ghost diagrams-toggle"
              data-diagrams-toggle=""
              aria-haspopup="dialog"
              aria-expanded={diagramsOpen}
              aria-label={`Diagrams: ${activeEntry?.name ?? ""}`}
              onClick={() => setDiagramsOpen((o) => !o)}
              title="Saved diagrams: switch, rename or delete"
            >
              <IconDiagrams /> <span className="label diagrams-current">{activeEntry?.name}</span> <IconChevronDown />
            </button>
            {diagramsOpen && (
              <DiagramsMenu entries={doc.entries} activeId={doc.id} onOpen={openDiagram} onRename={doc.rename} onDelete={deleteDiagram} onClose={() => setDiagramsOpen(false)} />
            )}
          </div>
          <div className="menu-anchor">
            <button
              type="button"
              className="btn ghost"
              data-new-toggle=""
              aria-haspopup="menu"
              aria-expanded={newOpen}
              onClick={() => setNewOpen((o) => !o)}
              title="New diagram"
            >
              <IconFile /> <span className="label">New</span> <IconChevronDown />
            </button>
            {newOpen && <NewMenu onPick={startNewDiagram} onClose={() => setNewOpen(false)} />}
          </div>
          <button type="button" className="btn ghost" onClick={() => fileInputRef.current?.click()} title={`Open a file (${formatKey("Mod")}+O)`}>
            <IconFolder /> <span className="label">Open</span>
          </button>
          <div className="menu-anchor">
            <button
              type="button"
              className="btn ghost"
              data-download-toggle=""
              aria-haspopup="menu"
              aria-expanded={downloadOpen}
              onClick={() => setDownloadOpen((o) => !o)}
            >
              <IconDownload /> <span className="label">Download</span> <IconChevronDown />
            </button>
            {downloadOpen && <DownloadMenu onPick={(k) => void download(k)} onClose={() => setDownloadOpen(false)} />}
          </div>
          <span className="toolbar-sep" aria-hidden="true" />
          <button type="button" className="icon-btn" onClick={doc.undo} disabled={!doc.canUndo} aria-label="Undo" title={`Undo (${formatKey("Mod")}+Z)`}>
            <IconUndo />
          </button>
          <button type="button" className="icon-btn" onClick={doc.redo} disabled={!doc.canRedo} aria-label="Redo" title={`Redo (${formatKey("Mod")}+${formatKey("Shift")}+Z)`}>
            <IconRedo />
          </button>
        </nav>
        <div className="topbar-end">
          {updateReady && (
            <button type="button" className="btn primary" onClick={() => updaterRef.current?.applyUpdate()} title="A newer version is ready. Your diagrams are saved.">
              Update and reload
            </button>
          )}
          {installEvent && (
            <button
              type="button"
              className="btn ghost"
              onClick={async () => {
                await installEvent.prompt();
                setInstallEvent(null);
              }}
            >
              <IconInstall /> <span className="label">Install</span>
            </button>
          )}
          <button type="button" className="help-btn" onClick={() => setHelpOpen(true)} aria-label="Help, shortcuts and version" title="Help, shortcuts and version (?)">
            ?
          </button>
        </div>
      </header>

      {narrow && (
        <div className="pane-tabs" role="tablist" aria-label="View">
          <button type="button" role="tab" aria-selected={pane === "text"} onClick={() => setPane("text")}>
            Text{errors.length > 0 && <span className="badge">{errors.length}</span>}
          </button>
          <button type="button" role="tab" aria-selected={pane === "diagram"} onClick={() => setPane("diagram")}>
            Diagram
          </button>
        </div>
      )}

      <main className="workspace" style={narrow ? undefined : { gridTemplateColumns: `${(editorWidth * 100).toFixed(2)}% 6px 1fr` }}>
        <section className={`pane pane-text${narrow && pane !== "text" ? " is-hidden" : ""}`} aria-label="Text">
          <TextEditor key={doc.id} ref={editorRef} value={text} diagnostics={diagnostics} onChange={doc.setTextFromEditor} />
          <footer className="statusbar">
            {firstProblem ? (
              <button type="button" className={`status-problem ${firstProblem.severity}`} onClick={() => showInText(firstProblem.from, firstProblem.to)}>
                {errors.length ? `${errors.length} error${errors.length > 1 ? "s" : ""}` : `${warnings.length} warning${warnings.length > 1 ? "s" : ""}`} · line {getLineNumber(firstProblem.from)}:{" "}
                {firstProblem.message}
              </button>
            ) : (
              <span className="status-ok">{createSummary(parsed)}</span>
            )}
            <span className="status-format">Mermaid</span>
          </footer>
        </section>
        {!narrow && <div className="splitter" role="separator" aria-orientation="vertical" aria-label="Resize the text pane" onPointerDown={startResize} />}
        <section className={`pane pane-diagram${narrow && pane !== "diagram" ? " is-hidden" : ""}`} aria-label="Diagram">
          {parsed.kind === "class" && <ClassPane key={`${doc.id}:class`} ref={paneRef} {...paneProps} diagram={parsed.diagram} />}
          {parsed.kind === "sequence" && <SequencePane key={`${doc.id}:sequence`} ref={paneRef} {...paneProps} diagram={parsed.diagram} />}
          {parsed.kind === "state" && <StatePane key={`${doc.id}:state`} ref={paneRef} {...paneProps} diagram={parsed.diagram} />}
          {parsed.kind === "gantt" && <GanttPane key={`${doc.id}:gantt`} ref={paneRef} {...paneProps} diagram={parsed.diagram} />}
          <div className="zoom-tools" role="toolbar" aria-label="Zoom">
            <button type="button" className="icon-btn" aria-label="Zoom out" title="Zoom out (-)" onClick={() => canvasRef.current?.zoomBy(1 / 1.2)}>
              <IconZoomOut />
            </button>
            <button type="button" className="icon-btn" aria-label="Zoom in" title="Zoom in (+)" onClick={() => canvasRef.current?.zoomBy(1.2)}>
              <IconZoomIn />
            </button>
            <button type="button" className="icon-btn" aria-label="Zoom to fit" title="Zoom to fit (F)" onClick={() => canvasRef.current?.fit()}>
              <IconFit />
            </button>
          </div>
        </section>
      </main>

      <input
        ref={fileInputRef}
        type="file"
        accept=".mmd,.mermaid,.md,.txt,text/plain,text/markdown"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void openFile(file);
        }}
      />
      <HelpDialog open={helpOpen} kind={kind} version={VERSION} onClose={() => setHelpOpen(false)} onCheckForUpdates={checkForUpdates} />
      <div className="toast-region" role="status" aria-live="polite">
        {toast && <div className="toast">{toast}</div>}
      </div>
    </div>
  );
}
