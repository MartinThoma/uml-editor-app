import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiagramCanvas, type DiagramCanvasHandle, type InlineEdit } from "./canvas/DiagramCanvas";
import type { Selection } from "./canvas/DiagramSvg";
import { TextEditor, type TextEditorHandle } from "./editor/TextEditor";
import { createFileStem, createPngBlob, createSvgExport, downloadBlob } from "./export/exportDiagram";
import type { Point } from "./layout/layout";
import { startAutoUpdate, type AutoUpdateController, type UpdateCheckResult } from "./pwa/autoUpdate";
import { useDocument } from "./state/document";
import { loadUiSettings, loadViewport, saveUiSettings, saveViewport, type Viewport } from "./state/storage";
import { HelpDialog } from "./ui/HelpDialog";
import {
  AppMark,
  IconChevronDown,
  IconClass,
  IconDownload,
  IconFile,
  IconFit,
  IconFolder,
  IconInstall,
  IconLayout,
  IconNote,
  IconRedo,
  IconUndo,
  IconZoomIn,
  IconZoomOut,
} from "./ui/icons";
import { ClassInspector, NoteInspector, RelationInspector } from "./ui/Inspector";
import { checkTextFieldFocused, findShortcut, formatKey } from "./ui/shortcuts";
import { useDismiss } from "./ui/useDismiss";
import { computeAutoLayout, renamePositionKeys } from "./layout/layout";
import {
  addClass,
  addMember,
  addNote,
  addRelation,
  checkValidClassName,
  createUniqueClassName,
  deleteClass,
  deleteNote,
  deleteRelation,
  findClass,
  getMemberSource,
  renameClass,
  setClassKind,
  setRelationType,
  swapRelationEnds,
  updateMember,
  updateNote,
  updateRelation,
} from "./uml/edits";
import { parseDiagram } from "./uml/parser";

const VERSION = __APP_VERSION__;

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

export function App() {
  const doc = useDocument();
  const { text, diagram, boxes, positions } = doc;
  const narrow = useNarrowScreen();
  const [pane, setPane] = useState<"text" | "diagram">("diagram");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [inlineEdit, setInlineEdit] = useState<InlineEdit | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [editorWidth, setEditorWidth] = useState(() => loadUiSettings().editorWidth);
  const [updateReady, setUpdateReady] = useState(false);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const initialViewport = useMemo(() => loadViewport(), []);
  const canvasRef = useRef<DiagramCanvasHandle>(null);
  const editorRef = useRef<TextEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const updaterRef = useRef<AutoUpdateController | null>(null);
  const textRef = useRef(text);
  textRef.current = text;

  /* -------------------------------------------------------------- */
  /* Feedback                                                        */
  /* -------------------------------------------------------------- */

  const showToast = useCallback((message: string) => setToast(message), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  // Drop a selection whose target no longer exists (deleted in the text, undone, ...).
  useEffect(() => {
    if (!selection) return;
    const exists =
      selection.type === "class"
        ? diagram.classes.some((c) => c.name === selection.id)
        : selection.type === "note"
          ? diagram.notes.some((n) => n.id === selection.id)
          : diagram.relations.some((r) => r.id === selection.id);
    if (!exists) setSelection(null);
  }, [diagram, selection]);

  /* -------------------------------------------------------------- */
  /* Edits (each produces new text from the current parse)           */
  /* -------------------------------------------------------------- */

  /** Apply a text edit computed from the latest text and its parse; returns the parse of the new text. */
  const edit = useCallback(
    (change: (text: string, d: ReturnType<typeof parseDiagram>) => string, positionsOverride?: typeof positions) => {
      const current = textRef.current;
      const next = change(current, parseDiagram(current));
      if (next !== current || positionsOverride) doc.commit(next, positionsOverride);
      textRef.current = next;
      return parseDiagram(next);
    },
    [doc],
  );

  const addClassAt = useCallback(
    (at: Point | null) => {
      const name = createUniqueClassName(diagram);
      const center = at ?? canvasRef.current?.getVisibleCenter() ?? { x: 0, y: 0 };
      const pos = { x: Math.round(center.x - 60), y: Math.round(center.y - 30) };
      edit((t, d) => addClass(t, d, name), { ...positions, [name]: pos });
      setSelection({ type: "class", id: name });
      setInlineEdit({ kind: "title", id: name });
      if (narrow) setPane("diagram");
    },
    [diagram, edit, positions, narrow],
  );

  const renameSelected = useCallback(
    (oldName: string, newName: string): boolean => {
      const name = newName.trim();
      if (name === oldName) return true;
      if (!checkValidClassName(name)) {
        showToast("A class name cannot be empty or contain ` { } or \".");
        return false;
      }
      if (diagram.classes.some((c) => c.name === name)) {
        showToast(`There is already a class named ${name}.`);
        return false;
      }
      const nextPositions = renamePositionKeys(positions, oldName, name);
      edit((t, d) => renameClass(t, findClass(d, oldName)!, name), nextPositions);
      setSelection({ type: "class", id: name });
      return true;
    },
    [diagram, positions, edit, showToast],
  );

  const deleteSelection = useCallback(() => {
    if (!selection) return;
    if (selection.type === "class") edit((t, d) => deleteClass(t, d, findClass(d, selection.id)!));
    else if (selection.type === "relation") edit((t, d) => deleteRelation(t, d.relations.find((r) => r.id === selection.id)!));
    else edit((t, d) => deleteNote(t, d.notes.find((n) => n.id === selection.id)!));
    setSelection(null);
    canvasRef.current?.focus();
  }, [selection, edit]);

  const connect = useCallback(
    (from: string, to: string | null, at: Point) => {
      if (to) {
        const next = edit((t, d) => addRelation(t, d, from, to));
        const rel = next.relations.filter((r) => r.from === from && r.to === to).pop();
        if (rel) setSelection({ type: "relation", id: rel.id });
        return;
      }
      const name = createUniqueClassName(diagram);
      const pos = { x: Math.round(at.x - 60), y: Math.round(at.y - 20) };
      edit((t, d) => {
        const withClass = addClass(t, d, name);
        return addRelation(withClass, parseDiagram(withClass), from, name);
      }, { ...positions, [name]: pos });
      setSelection({ type: "class", id: name });
      setInlineEdit({ kind: "title", id: name });
    },
    [diagram, positions, edit],
  );

  const commitInline = useCallback(
    (target: InlineEdit, value: string) => {
      setInlineEdit(null);
      if (target.kind === "title") renameSelected(target.id, value);
      else if (target.kind === "member") edit((t, d) => updateMember(t, findClass(d, target.id)!.members[target.index], value));
      else if (target.kind === "new-member") {
        const line = value.trim();
        if (line) edit((t, d) => addMember(t, d, findClass(d, target.id)!, target.memberKind === "method" && !line.includes("(") ? `${line}()` : line));
      } else if (target.kind === "note") edit((t, d) => updateNote(t, d.notes.find((n) => n.id === target.id)!, value));
      requestAnimationFrame(() => canvasRef.current?.focus());
    },
    [edit, renameSelected],
  );

  const getInlineValue = useCallback(
    (target: InlineEdit): string => {
      if (target.kind === "title") return target.id;
      if (target.kind === "new-member") return "";
      if (target.kind === "note") return diagram.notes.find((n) => n.id === target.id)?.text ?? "";
      const member = findClass(diagram, target.id)?.members[target.index];
      return member ? getMemberSource(text, member) : "";
    },
    [diagram, text],
  );

  const arrangeAll = useCallback(() => {
    doc.commitPositions(computeAutoLayout(diagram, boxes));
    requestAnimationFrame(() => canvasRef.current?.fit());
  }, [doc, diagram, boxes]);

  const moveSelectionBy = useCallback(
    (dx: number, dy: number) => {
      if (!selection || selection.type === "relation" || !positions[selection.id]) return;
      const p = positions[selection.id];
      doc.commitPositions({ ...positions, [selection.id]: { x: p.x + dx, y: p.y + dy } });
      canvasRef.current?.reveal(selection.id);
    },
    [selection, positions, doc],
  );

  const showInText = useCallback(
    (from: number, to: number) => {
      if (narrow) setPane("text");
      requestAnimationFrame(() => editorRef.current?.reveal(from, to, true));
    },
    [narrow],
  );

  /* -------------------------------------------------------------- */
  /* Files                                                           */
  /* -------------------------------------------------------------- */

  const download = useCallback(
    async (kind: "svg" | "png" | "mmd") => {
      setDownloadOpen(false);
      const stem = createFileStem(diagram.classes[0]?.name);
      if (kind === "mmd") {
        downloadBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), `${stem}.mmd`);
        return;
      }
      const group = document.querySelector<SVGGElement>(".diagram-canvas [data-diagram]");
      if (!group || boxes.size === 0) {
        showToast("There is nothing to download yet: add a class first.");
        return;
      }
      try {
        const svg = await createSvgExport(group);
        if (kind === "svg") downloadBlob(new Blob([svg.markup], { type: "image/svg+xml" }), `${stem}.svg`);
        else downloadBlob(await createPngBlob(svg, 2), `${stem}.png`);
      } catch (error) {
        showToast(`The download failed: ${(error as Error).message}`);
      }
    },
    [diagram, text, boxes, showToast],
  );

  const openFile = useCallback(
    async (file: File) => {
      const content = await file.text();
      const parsed = parseDiagram(content);
      if (!parsed.classes.length && !confirm(`${file.name} contains no classes. Open it anyway?`)) return;
      doc.commit(content, {});
      setSelection(null);
      requestAnimationFrame(() => canvasRef.current?.fit());
      showToast(`Opened ${file.name}. Undo brings back the previous diagram.`);
    },
    [doc, showToast],
  );

  const startNewDiagram = useCallback(() => {
    if (!confirm("Start a new, empty diagram? The current one is replaced; Undo brings it back.")) return;
    doc.commit("classDiagram\n", {});
    setSelection(null);
  }, [doc]);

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
          return run(() => addClassAt(null));
        case "edit":
          if (!selection) return;
          return run(() => {
            if (selection.type === "class") setInlineEdit({ kind: "title", id: selection.id });
            else if (selection.type === "note") setInlineEdit({ kind: "note", id: selection.id });
            else document.querySelector<HTMLSelectElement>(".inspector select")?.focus();
          });
        case "delete":
          if (!selection) return;
          return run(deleteSelection);
        case "move": {
          if (!selection || selection.type === "relation") return;
          const step = event.shiftKey ? 40 : 8;
          const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
          if (!delta) return;
          return run(() => moveSelectionBy(delta[0], delta[1]));
        }
        case "auto-layout":
          return run(arrangeAll);
        case "fit":
          return run(() => canvasRef.current?.fit());
        case "zoom-in":
          return run(() => canvasRef.current?.zoomBy(1.2));
        case "zoom-out":
          return run(() => canvasRef.current?.zoomBy(1 / 1.2));
        case "escape":
          if (helpOpen || downloadOpen) return;
          return run(() => {
            setInlineEdit(null);
            setSelection(null);
          });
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
  }, [doc, selection, download, addClassAt, deleteSelection, moveSelectionBy, arrangeAll, helpOpen, downloadOpen, narrow]);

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

  const errors = diagram.diagnostics.filter((d) => d.severity === "error");
  const warnings = diagram.diagnostics.filter((d) => d.severity === "warning");
  const firstProblem = errors[0] ?? warnings[0];
  const selectedClass = selection?.type === "class" ? findClass(diagram, selection.id) : undefined;
  const selectedRelation = selection?.type === "relation" ? diagram.relations.find((r) => r.id === selection.id) : undefined;
  const selectedNote = selection?.type === "note" ? diagram.notes.find((n) => n.id === selection.id) : undefined;
  const getLineNumber = (offset: number): number => text.slice(0, offset).split("\n").length;

  return (
    <div className={`app${narrow ? " is-narrow" : ""}`}>
      <header className="topbar">
        <div className="brand">
          <AppMark />
          <span className="brand-name">UML Editor</span>
        </div>
        <nav className="toolbar" aria-label="File and history">
          <button type="button" className="btn ghost" onClick={startNewDiagram} title="New diagram">
            <IconFile /> <span className="label">New</span>
          </button>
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
            <button type="button" className="btn primary" onClick={() => updaterRef.current?.applyUpdate()} title="A newer version is ready. Your diagram is saved.">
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
          <TextEditor ref={editorRef} value={text} diagnostics={diagram.diagnostics} onChange={doc.setTextFromEditor} />
          <footer className="statusbar">
            {firstProblem ? (
              <button type="button" className={`status-problem ${firstProblem.severity}`} onClick={() => showInText(firstProblem.from, firstProblem.to)}>
                {errors.length ? `${errors.length} error${errors.length > 1 ? "s" : ""}` : `${warnings.length} warning${warnings.length > 1 ? "s" : ""}`} · line {getLineNumber(firstProblem.from)}:{" "}
                {firstProblem.message}
              </button>
            ) : (
              <span className="status-ok">
                {diagram.classes.length} class{diagram.classes.length === 1 ? "" : "es"} · {diagram.relations.length} relation{diagram.relations.length === 1 ? "" : "s"}
              </span>
            )}
            <span className="status-format">Mermaid</span>
          </footer>
        </section>
        {!narrow && <div className="splitter" role="separator" aria-orientation="vertical" aria-label="Resize the text pane" onPointerDown={startResize} />}
        <section className={`pane pane-diagram${narrow && pane !== "diagram" ? " is-hidden" : ""}`} aria-label="Diagram">
          <DiagramCanvas
            ref={canvasRef}
            diagram={diagram}
            boxes={boxes}
            positions={positions}
            selection={selection}
            viewport={initialViewport}
            inlineEdit={inlineEdit}
            onViewportChange={onViewportChange}
            onSelect={setSelection}
            onMove={(id, pos) => doc.commitPositions({ ...positions, [id]: pos })}
            onAddClassAt={addClassAt}
            onConnect={connect}
            onInlineEditChange={setInlineEdit}
            onInlineCommit={commitInline}
            getInlineValue={getInlineValue}
          />
          <div className="canvas-tools" role="toolbar" aria-label="Diagram tools">
            <button type="button" className="btn" onClick={() => addClassAt(null)} title="Add a class (N)">
              <IconClass /> <span className="label">Class</span>
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                const target = selectedClass?.name ?? null;
                const created = edit((t, d) => addNote(t, d, "Note", target)).notes.at(-1);
                if (created) {
                  setSelection({ type: "note", id: created.id });
                  setInlineEdit({ kind: "note", id: created.id });
                }
              }}
              title={selectedClass ? `Add a note for ${selectedClass.name}` : "Add a note"}
            >
              <IconNote /> <span className="label">Note</span>
            </button>
            <button type="button" className="btn" onClick={arrangeAll} title="Arrange everything automatically (L)">
              <IconLayout /> <span className="label">Arrange</span>
            </button>
          </div>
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
          {selectedClass && (
            <ClassInspector
              key={selectedClass.name}
              cls={selectedClass}
              allClasses={diagram.classes.map((c) => c.name)}
              relations={diagram.relations}
              getMemberSource={(m) => getMemberSource(text, m)}
              onRename={(name) => renameSelected(selectedClass.name, name)}
              onSetKind={(kind) => edit((t, d) => setClassKind(t, d, findClass(d, selectedClass.name)!, kind))}
              onUpdateMember={(member, value) => {
                const index = selectedClass.members.indexOf(member);
                edit((t, d) => updateMember(t, findClass(d, selectedClass.name)!.members[index], value));
              }}
              onAddMember={(value) => edit((t, d) => addMember(t, d, findClass(d, selectedClass.name)!, value))}
              onAddRelation={(to, type) => {
                const name = to.trim();
                if (!checkValidClassName(name)) {
                  showToast("Enter a class name without ` { } or \".");
                  return;
                }
                edit((t, d) => addRelation(t, d, selectedClass.name, name, type));
              }}
              onSelectRelation={(id) => setSelection({ type: "relation", id })}
              onAddNote={() => {
                const created = edit((t, d) => addNote(t, d, "Note", selectedClass.name)).notes.at(-1);
                if (created) {
                  setSelection({ type: "note", id: created.id });
                  setInlineEdit({ kind: "note", id: created.id });
                }
              }}
              onShowInText={() => {
                const span = selectedClass.declSpan ?? selectedClass.refs[0]?.span;
                if (span) showInText(span.from, span.to);
              }}
              onDelete={deleteSelection}
              onClose={() => setSelection(null)}
            />
          )}
          {selectedRelation && (
            <RelationInspector
              key={selectedRelation.id}
              relation={selectedRelation}
              onSetType={(type) => edit((t, d) => setRelationType(t, d.relations.find((r) => r.id === selectedRelation.id)!, type))}
              onUpdate={(patch) => edit((t, d) => updateRelation(t, d.relations.find((r) => r.id === selectedRelation.id)!, patch))}
              onSwap={() => {
                edit((t, d) => swapRelationEnds(t, d.relations.find((r) => r.id === selectedRelation.id)!));
              }}
              onSelectClass={(name) => setSelection({ type: "class", id: name })}
              onShowInText={() => showInText(selectedRelation.span.from, selectedRelation.span.to)}
              onDelete={deleteSelection}
              onClose={() => setSelection(null)}
            />
          )}
          {selectedNote && (
            <NoteInspector
              key={selectedNote.id}
              note={selectedNote}
              onUpdate={(value) => edit((t, d) => updateNote(t, d.notes.find((n) => n.id === selectedNote.id)!, value))}
              onShowInText={() => showInText(selectedNote.span.from, selectedNote.span.to)}
              onDelete={deleteSelection}
              onClose={() => setSelection(null)}
            />
          )}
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
      <HelpDialog open={helpOpen} version={VERSION} onClose={() => setHelpOpen(false)} onCheckForUpdates={checkForUpdates} />
      <div className="toast-region" role="status" aria-live="polite">
        {toast && <div className="toast">{toast}</div>}
      </div>
    </div>
  );
}
