/**
 * The diagram pane for sequence diagrams. The layout follows from the text, so
 * nothing is stored: dragging a participant sideways reorders the
 * declarations, and the arrow keys move messages and notes up and down.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { DiagramCanvas, type CanvasMode, type InlineEdit, type Selection } from "../canvas/DiagramCanvas";
import type { Point } from "../layout/layout";
import {
  addMessage,
  addNote,
  addParticipant,
  checkValidParticipantId,
  createUniqueParticipantId,
  deleteMessage,
  deleteNote,
  deleteParticipant,
  moveParticipant,
  moveStatement,
  renameParticipant,
  reverseMessage,
  setBlockKind,
  setParticipantKind,
  setParticipantLabel,
  toggleAutonumber,
  unwrapBlock,
  updateBlockLabel,
  updateMessage,
  updateNote,
  wrapInBlock,
} from "../sequence/edits";
import { computeSequenceLayout, findInsertOffset, findParticipantColumn, getInsertIndex, type SequenceLayout } from "../sequence/layout";
import { findParticipant, getParticipantTitle, type ParticipantKind, type SequenceDiagram } from "../sequence/model";
import { parseSequenceDiagram } from "../sequence/parser";
import { SequenceSvg } from "../sequence/SequenceSvg";
import type { Span } from "../uml/model";
import { IconActor, IconNote, IconNumbers, IconParticipant } from "../ui/icons";
import { BlockInspector, decodeLineBreaks, encodeLineBreaks, MessageInspector, ParticipantInspector, SequenceNoteInspector } from "../ui/SequenceInspector";
import { findDataTarget, useTextEdit, type PaneHandle, type PaneProps } from "./shared";

const TARGETS = { "data-participant-id": "participant", "data-message-id": "message", "data-note-id": "note", "data-block-id": "block" };
const KEY_PREFIX = "p:";

function getParticipantKey(id: string): string {
  return `${KEY_PREFIX}${id}`;
}

function getParticipantId(key: string): string {
  return key.slice(KEY_PREFIX.length);
}

/** After a statement moved, the id (`m<n>`, `n<n>`) of the statement with the same text closest to where it went. */
function findMovedStatementId(text: string, items: { id: string; span: Span }[], statement: string, oldFrom: number, direction: -1 | 1): string | null {
  const same = items.filter((item) => text.slice(item.span.from, item.span.to) === statement);
  const moved = same.filter((item) => (direction < 0 ? item.span.from < oldFrom : item.span.from > oldFrom));
  const pool = moved.length ? moved : same;
  pool.sort((a, b) => Math.abs(a.span.from - oldFrom) - Math.abs(b.span.from - oldFrom));
  return pool[0]?.id ?? null;
}

/** The statement inserted before offset `at` (the first one from there), or appended (the last one). */
function findInserted<T extends { span: Span }>(items: T[], at: number | null): T | undefined {
  const sorted = [...items].sort((a, b) => a.span.from - b.span.from);
  if (at === null) return sorted.at(-1);
  return sorted.find((item) => item.span.from >= at);
}

export const SequencePane = forwardRef<PaneHandle, PaneProps & { diagram: SequenceDiagram }>(function SequencePane(props, ref) {
  const { doc, diagram, canvasRef, showToast, showInText } = props;
  const [selection, setSelection] = useState<Selection | null>(null);
  const [inlineEdit, setInlineEdit] = useState<InlineEdit | null>(null);
  const edit = useTextEdit(doc, parseSequenceDiagram);
  const layout = useMemo(() => computeSequenceLayout(diagram), [diagram]);

  // While a participant is dragged, lay out with it at the pointer (one cached layout per drag position).
  const dragCache = useRef<{ key: string; x: number; layout: SequenceLayout } | null>(null);
  const getLayout = useCallback(
    (override: { id: string; pos: Point } | null): SequenceLayout => {
      if (!override) return layout;
      const head = layout.rects.get(override.id);
      if (!head) return layout;
      const x = override.pos.x + head.width / 2;
      const cached = dragCache.current;
      if (cached && cached.key === override.id && cached.x === x) return cached.layout;
      const next = computeSequenceLayout(diagram, { id: getParticipantId(override.id), x });
      dragCache.current = { key: override.id, x, layout: next };
      return next;
    },
    [diagram, layout],
  );

  useEffect(() => {
    if (!selection) return;
    const exists =
      selection.type === "participant"
        ? !!findParticipant(diagram, getParticipantId(selection.id))
        : selection.type === "message"
          ? diagram.messages.some((m) => m.id === selection.id)
          : selection.type === "note"
            ? diagram.notes.some((n) => n.id === selection.id)
            : diagram.blocks.some((b) => b.id === selection.id);
    if (!exists) setSelection(null);
  }, [diagram, selection]);

  const selectParticipant = useCallback((id: string) => setSelection({ type: "participant", id: getParticipantKey(id) }), []);
  const getTitle = useCallback((id: string) => {
    const p = findParticipant(diagram, id);
    return p ? getParticipantTitle(p) : id;
  }, [diagram]);

  /* -------------------------------------------------------------- */
  /* Edits                                                           */
  /* -------------------------------------------------------------- */

  const addParticipantAt = useCallback(
    (kind: ParticipantKind, index: number) => {
      const id = createUniqueParticipantId(diagram, kind === "actor" ? "Actor" : "Participant");
      edit((t, d) => addParticipant(t, d, id, kind, index));
      setSelection({ type: "participant", id: getParticipantKey(id) });
      setInlineEdit({ kind: "participant", id: getParticipantKey(id) });
      props.showDiagram();
    },
    [diagram, edit, props],
  );

  /** Rename (a valid id and no display name) or set the display name. */
  const renameOrRelabel = useCallback(
    (id: string, value: string): boolean => {
      const p = findParticipant(diagram, id);
      if (!p) return false;
      const trimmed = value.trim();
      if (!trimmed) return false;
      if (p.label === null && trimmed !== id && checkValidParticipantId(trimmed)) {
        if (findParticipant(diagram, trimmed)) {
          showToast(`There is already a participant named ${trimmed}.`);
          return false;
        }
        edit((t, d) => renameParticipant(t, findParticipant(d, id)!, trimmed));
        setSelection({ type: "participant", id: getParticipantKey(trimmed) });
        return true;
      }
      if (trimmed === getParticipantTitle(p)) return true;
      // A name with spaces or punctuation becomes the display name; the id stays.
      edit((t, d) => setParticipantLabel(t, d, findParticipant(d, id)!, trimmed === id ? "" : trimmed));
      return true;
    },
    [diagram, edit, showToast],
  );

  const renameParticipantId = useCallback(
    (id: string, value: string): boolean => {
      const name = value.trim();
      if (name === id) return true;
      if (!checkValidParticipantId(name)) {
        showToast("An id has letters, digits, _ and . only, and is not a keyword such as end or loop. Put other text into the display name.");
        return false;
      }
      if (findParticipant(diagram, name)) {
        showToast(`There is already a participant named ${name}.`);
        return false;
      }
      edit((t, d) => renameParticipant(t, findParticipant(d, id)!, name));
      setSelection({ type: "participant", id: getParticipantKey(name) });
      return true;
    },
    [diagram, edit, showToast],
  );

  const deleteSelection = useCallback((): boolean => {
    if (!selection) return false;
    const { type, id } = selection;
    if (type === "participant") edit((t, d) => deleteParticipant(t, findParticipant(d, getParticipantId(id))!));
    else if (type === "message") edit((t, d) => deleteMessage(t, d.messages.find((m) => m.id === id)!));
    else if (type === "note") edit((t, d) => deleteNote(t, d.notes.find((n) => n.id === id)!));
    else edit((t, d) => unwrapBlock(t, d.blocks.find((b) => b.id === id)!));
    setSelection(null);
    canvasRef.current?.focus();
    return true;
  }, [selection, edit, canvasRef]);

  const moveParticipantBy = useCallback(
    (id: string, direction: -1 | 1) => {
      const index = diagram.participants.findIndex((p) => p.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= diagram.participants.length) return;
      edit((t, d) => moveParticipant(t, d, id, target));
    },
    [diagram, edit],
  );

  /** Move a message or note one step up or down within its block, keeping it selected. */
  const moveItem = useCallback(
    (type: "message" | "note", id: string, direction: -1 | 1) => {
      let statement = "";
      let oldFrom = -1;
      let newText = "";
      const next = edit((t, d) => {
        const item = (type === "message" ? d.messages : d.notes).find((x) => x.id === id);
        if (!item) return t;
        statement = t.slice(item.span.from, item.span.to);
        oldFrom = item.span.from;
        newText = moveStatement(t, d, item.span, direction);
        return newText;
      });
      if (!newText) return;
      const movedId = findMovedStatementId(newText, type === "message" ? next.messages : next.notes, statement, oldFrom, direction);
      if (movedId) setSelection({ type, id: movedId });
    },
    [edit],
  );

  const connect = useCallback(
    (fromKey: string, toKey: string | null, at: Point) => {
      const from = getParticipantId(fromKey);
      const insertAt = findInsertOffset(layout, at.y);
      if (toKey) {
        const to = getParticipantId(toKey);
        const next = edit((t, d) => addMessage(t, d, from, to, "message", insertAt));
        const created = findInserted(next.messages.filter((m) => m.from === from && m.to === to), insertAt);
        if (created) {
          setSelection({ type: "message", id: created.id });
          setInlineEdit({ kind: "message", id: created.id });
        }
        return;
      }
      // Dropped on empty space: a new participant there, and the message to it.
      const id = createUniqueParticipantId(diagram);
      const index = getInsertIndex(layout, at.x);
      edit((t, d) => {
        const withParticipant = addParticipant(t, d, id, "participant", index);
        const parsed = parseSequenceDiagram(withParticipant);
        return addMessage(withParticipant, parsed, from, id, "message", findInsertOffset(computeSequenceLayout(parsed), at.y));
      });
      setSelection({ type: "participant", id: getParticipantKey(id) });
      setInlineEdit({ kind: "participant", id: getParticipantKey(id) });
    },
    [diagram, layout, edit],
  );

  const addNoteFor = useCallback(() => {
    let targets: string[];
    let placement: "left of" | "right of" | "over" = "over";
    let at: number | null = null;
    if (selection?.type === "participant") {
      targets = [getParticipantId(selection.id)];
      placement = "right of";
    } else if (selection?.type === "message") {
      const m = diagram.messages.find((x) => x.id === selection.id)!;
      targets = m.from === m.to ? [m.from] : [m.from, m.to];
      // Right after the message, in the same block.
      const index = layout.rows.findIndex((r) => r.from === m.span.from);
      at = layout.rows[index + 1]?.from ?? null;
    } else if (diagram.participants.length) {
      targets = [diagram.participants[0].id];
    } else {
      showToast("Add a participant first: a note stands next to or over a lifeline.");
      return;
    }
    const next = edit((t, d) => addNote(t, d, targets, placement, "Note", at));
    const created = findInserted(next.notes.filter((n) => n.targets.join(",") === targets.join(",")), at);
    if (created) {
      setSelection({ type: "note", id: created.id });
      setInlineEdit({ kind: "note", id: created.id });
    }
  }, [selection, diagram, layout, edit, showToast]);

  /* -------------------------------------------------------------- */
  /* In-place editing                                                */
  /* -------------------------------------------------------------- */

  const getInlineValue = useCallback(
    (target: InlineEdit): string => {
      if (target.kind === "participant") {
        const p = findParticipant(diagram, getParticipantId(target.id));
        return p ? encodeLineBreaks(getParticipantTitle(p)) : "";
      }
      if (target.kind === "message") return encodeLineBreaks(diagram.messages.find((m) => m.id === target.id)?.text ?? "");
      if (target.kind === "note") return diagram.notes.find((n) => n.id === target.id)?.text ?? "";
      return diagram.blocks.find((b) => b.id === target.id)?.label ?? "";
    },
    [diagram],
  );

  const commitInline = useCallback(
    (target: InlineEdit, value: string) => {
      setInlineEdit(null);
      if (target.kind === "participant") renameOrRelabel(getParticipantId(target.id), decodeLineBreaks(value));
      else if (target.kind === "message") edit((t, d) => updateMessage(t, d.messages.find((m) => m.id === target.id)!, { text: decodeLineBreaks(value) }));
      else if (target.kind === "note") edit((t, d) => updateNote(t, d.notes.find((n) => n.id === target.id)!, { text: value }));
      else edit((t, d) => updateBlockLabel(t, d.blocks.find((b) => b.id === target.id)!, value));
      requestAnimationFrame(() => canvasRef.current?.focus());
    },
    [edit, renameOrRelabel, canvasRef],
  );

  const onDoubleClick = useCallback(
    (target: Selection | null, _element: Element, at: Point) => {
      if (!target) return addParticipantAt("participant", getInsertIndex(layout, at.x));
      setSelection(target);
      setInlineEdit({ kind: target.type, id: target.id });
    },
    [layout, addParticipantAt],
  );

  /* -------------------------------------------------------------- */
  /* Keyboard                                                        */
  /* -------------------------------------------------------------- */

  useImperativeHandle(ref, () => ({
    addShape: () => addParticipantAt("participant", diagram.participants.length),
    editSelection: () => {
      if (!selection) return false;
      setInlineEdit({ kind: selection.type, id: selection.id });
      return true;
    },
    deleteSelection,
    moveSelection: (dx, dy) => {
      if (!selection) return false;
      if (selection.type === "participant") {
        if (dx) moveParticipantBy(getParticipantId(selection.id), dx < 0 ? -1 : 1);
        return true;
      }
      if (selection.type === "message" || selection.type === "note") {
        if (dy) moveItem(selection.type, selection.id, dy < 0 ? -1 : 1);
        return true;
      }
      return false;
    },
    arrange: () => showToast("Sequence diagrams are laid out from the text: reorder participants by dragging them, messages with ↑ and ↓."),
    clearSelection: () => {
      setInlineEdit(null);
      setSelection(null);
    },
  }));

  /* -------------------------------------------------------------- */
  /* Canvas                                                          */
  /* -------------------------------------------------------------- */

  const actors = useMemo(() => new Set(diagram.participants.filter((p) => p.kind === "actor").map((p) => p.id)), [diagram]);
  const typed = useMemo(() => new Set(diagram.participants.filter((p) => p.type).map((p) => p.id)), [diagram]);

  const mode = useMemo<CanvasMode>(
    () => ({
      ariaLabel: "Sequence diagram. Double-click to add a participant; drag the handle below a selected participant to another lifeline to send a message.",
      emptyHint: (
        <>
          <p>Nothing to draw yet.</p>
          <p>
            Double-click here to add a participant, or write <code>Alice-&gt;&gt;Bob: Hello</code> in the text.
          </p>
        </>
      ),
      isEmpty: diagram.participants.length === 0,
      computeRects: (override) => getLayout(override).rects,
      renderDrawing: (_rects, sel, override) => <SequenceSvg layout={getLayout(override)} actors={actors} typed={typed} title={diagram.title} selection={sel} />,
      findTarget: (element) => findDataTarget(element, TARGETS),
      checkDraggable: (target) => target.type === "participant",
      constrainDrag: (_id, pos, origin) => ({ x: pos.x, y: origin.y }),
      getHandle: (sel) => {
        if (sel.type !== "participant") return null;
        const p = layout.participants.find((q) => q.key === sel.id);
        if (!p) return null;
        return { id: p.key, x: p.x + 16, y: p.head.y + p.head.height + 16, title: "Drag to a lifeline to send a message, or to empty space to add a participant" };
      },
      findDropTarget: (at) => {
        const column = findParticipantColumn(layout, at);
        return column ? getParticipantKey(column) : null;
      },
      getInlineGeometry: (e, rects) => {
        if (e.kind === "participant") {
          const p = layout.participants.find((q) => q.key === e.id);
          const head = rects.get(e.id);
          if (!p || !head) return null;
          const width = Math.max(head.width, 160);
          const actor = actors.has(p.id);
          const y = actor ? head.y + head.height - 22 : head.y + head.height / 2 - 11;
          return { x: p.x - width / 2, y, width, height: 22, fontSize: 14, label: "Participant name", className: "is-title" };
        }
        if (e.kind === "message") {
          const m = layout.messages.find((x) => x.message.id === e.id);
          if (!m) return null;
          const width = Math.max(m.self ? 160 : Math.abs(m.x2 - m.x1), 160);
          const x = m.self ? m.x1 + 4 : (m.x1 + m.x2) / 2 - width / 2;
          return { x, y: m.y - 26, width, height: 22, fontSize: 13, label: "Message text", placeholder: "e.g. login(user)" };
        }
        if (e.kind === "note") {
          const n = rects.get(e.id);
          return n ? { x: n.x, y: n.y, width: Math.max(n.width, 200), height: Math.max(n.height, 60), fontSize: 12.5, label: "Note text", multiline: true } : null;
        }
        const frame = layout.frames.find((f) => f.block.id === e.id);
        if (!frame) return null;
        return { x: frame.rect.x + frame.tabWidth + 4, y: frame.rect.y + 2, width: Math.max(frame.rect.width - frame.tabWidth - 8, 180), height: 20, fontSize: 13, label: frame.block.kind === "rect" ? "Color" : "Condition" };
      },
    }),
    [diagram, layout, getLayout, actors, typed],
  );

  const onMove = useCallback(
    (key: string, pos: Point) => {
      const head = layout.rects.get(key);
      if (!head) return;
      const id = getParticipantId(key);
      const index = getInsertIndex(layout, pos.x + head.width / 2, id);
      edit((t, d) => moveParticipant(t, d, id, index));
    },
    [layout, edit],
  );

  /* -------------------------------------------------------------- */
  /* Inspectors                                                      */
  /* -------------------------------------------------------------- */

  const selectedParticipant = selection?.type === "participant" ? findParticipant(diagram, getParticipantId(selection.id)) : undefined;
  const selectedMessage = selection?.type === "message" ? diagram.messages.find((m) => m.id === selection.id) : undefined;
  const selectedNote = selection?.type === "note" ? diagram.notes.find((n) => n.id === selection.id) : undefined;
  const selectedBlock = selection?.type === "block" ? diagram.blocks.find((b) => b.id === selection.id) : undefined;
  const close = (): void => setSelection(null);

  return (
    <>
      <DiagramCanvas
        ref={canvasRef}
        mode={mode}
        selection={selection}
        viewport={props.viewport}
        inlineEdit={inlineEdit}
        onViewportChange={props.onViewportChange}
        onSelect={setSelection}
        onMove={onMove}
        onDoubleClick={onDoubleClick}
        onConnect={connect}
        onInlineEditChange={setInlineEdit}
        onInlineCommit={commitInline}
        getInlineValue={getInlineValue}
      />
      <div className="canvas-tools" role="toolbar" aria-label="Diagram tools">
        <button type="button" className="btn" onClick={() => addParticipantAt("participant", diagram.participants.length)} title="Add a participant (N)">
          <IconParticipant /> <span className="label">Participant</span>
        </button>
        <button type="button" className="btn" onClick={() => addParticipantAt("actor", diagram.participants.length)} title="Add an actor">
          <IconActor /> <span className="label">Actor</span>
        </button>
        <button type="button" className="btn" onClick={addNoteFor} title={selectedParticipant ? `Add a note right of ${getParticipantTitle(selectedParticipant)}` : selectedMessage ? "Add a note after the message" : "Add a note"}>
          <IconNote /> <span className="label">Note</span>
        </button>
        <button type="button" className="btn" aria-pressed={!!diagram.autonumber} onClick={() => edit((t, d) => toggleAutonumber(t, d))} title="Number the messages (autonumber)">
          <IconNumbers /> <span className="label">Numbers</span>
        </button>
      </div>
      {selectedParticipant && (
        <ParticipantInspector
          key={selectedParticipant.id}
          participant={selectedParticipant}
          index={diagram.participants.indexOf(selectedParticipant)}
          count={diagram.participants.length}
          messageCount={diagram.messages.filter((m) => m.from === selectedParticipant.id || m.to === selectedParticipant.id).length}
          onRename={(value) => renameParticipantId(selectedParticipant.id, value)}
          onSetLabel={(label) => edit((t, d) => setParticipantLabel(t, d, findParticipant(d, selectedParticipant.id)!, label))}
          onSetKind={(kind) => edit((t, d) => setParticipantKind(t, d, findParticipant(d, selectedParticipant.id)!, kind))}
          onMove={(direction) => moveParticipantBy(selectedParticipant.id, direction)}
          onAddNote={addNoteFor}
          onShowInText={() => {
            const span = selectedParticipant.declSpan ?? selectedParticipant.refs[0];
            if (span) showInText(span.from, span.to);
          }}
          onDelete={deleteSelection}
          onClose={close}
        />
      )}
      {selectedMessage && (
        <MessageInspector
          key={selectedMessage.id}
          message={selectedMessage}
          getTitle={getTitle}
          onUpdate={(patch) => edit((t, d) => updateMessage(t, d.messages.find((m) => m.id === selectedMessage.id)!, patch))}
          onReverse={() => edit((t, d) => reverseMessage(t, d.messages.find((m) => m.id === selectedMessage.id)!))}
          onMove={(direction) => moveItem("message", selectedMessage.id, direction)}
          onWrap={(kind) => {
            const next = edit((t) => wrapInBlock(t, selectedMessage.span, kind, kind === "rect" ? "rgb(230, 240, 255)" : kind === "alt" ? "condition" : ""));
            // The frame's first line goes where the message started.
            const block = next.blocks.find((b) => b.startSpan.from === selectedMessage.span.from);
            if (block) {
              setSelection({ type: "block", id: block.id });
              if (kind !== "rect") setInlineEdit({ kind: "block", id: block.id });
            }
          }}
          onSelectParticipant={selectParticipant}
          onShowInText={() => showInText(selectedMessage.span.from, selectedMessage.span.to)}
          onDelete={deleteSelection}
          onClose={close}
        />
      )}
      {selectedNote && (
        <SequenceNoteInspector
          key={selectedNote.id}
          note={selectedNote}
          getTitle={getTitle}
          onUpdate={(patch) => edit((t, d) => updateNote(t, d.notes.find((n) => n.id === selectedNote.id)!, patch))}
          onMove={(direction) => moveItem("note", selectedNote.id, direction)}
          onShowInText={() => showInText(selectedNote.span.from, selectedNote.span.to)}
          onDelete={deleteSelection}
          onClose={close}
        />
      )}
      {selectedBlock && (
        <BlockInspector
          key={selectedBlock.id}
          block={selectedBlock}
          onSetKind={(kind) => edit((t, d) => setBlockKind(t, d.blocks.find((b) => b.id === selectedBlock.id)!, kind))}
          onSetLabel={(label) => edit((t, d) => updateBlockLabel(t, d.blocks.find((b) => b.id === selectedBlock.id)!, label))}
          onShowInText={() => showInText(selectedBlock.startSpan.from, selectedBlock.endSpan?.to ?? selectedBlock.startSpan.to)}
          onUnwrap={deleteSelection}
          onClose={close}
        />
      )}
    </>
  );
});
