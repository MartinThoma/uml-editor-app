/**
 * The diagram pane for state diagrams. States and notes have stored positions
 * like classes; a composite state with children is a frame around them, and
 * dragging the frame moves what is inside.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useState } from "react";
import { DiagramCanvas, type CanvasMode, type InlineEdit, type Selection } from "../canvas/DiagramCanvas";
import { computeRelationGeometry } from "../layout/edges";
import type { Point, Rect } from "../layout/layout";
import {
  addDescription,
  addEndPoint,
  addNote,
  addState,
  addTransition,
  checkCanReverseTransition,
  checkValidStateId,
  createUniqueStateId,
  deleteNote,
  deleteState,
  deleteTransition,
  renameState,
  reverseTransition,
  setStateKind,
  setStateLabel,
  updateDescription,
  updateNote,
  updateTransitionLabel,
} from "../statechart/edits";
import {
  checkHasChildren,
  clipToShape,
  computeStateAutoLayout,
  computeStateRects,
  createStateBoxes,
  FRAME_HEADER,
  moveStateShape,
  renameStatePositionKeys,
} from "../statechart/layout";
import { checkInside, findState, getCompositeTitle, getStateTitle, type StateDiagram, type StateNode } from "../statechart/model";
import { parseStateDiagram } from "../statechart/parser";
import { createTransitionRelations, STATE_DIVIDER, STATE_LINE_HEIGHT, STATE_TITLE_BASELINE, StateSvg } from "../statechart/StateSvg";
import { IconLayout, IconNote, IconState } from "../ui/icons";
import { decodeLineBreaks, encodeLineBreaks } from "../ui/SequenceInspector";
import { StateInspector, StateNoteInspector, TransitionInspector } from "../ui/StateInspector";
import { findDataTarget, useTextEdit, type PaneHandle, type PaneProps } from "./shared";

const TARGETS = { "data-state-id": "state", "data-transition-id": "transition", "data-note-id": "note" };

function checkContains(rect: Rect, at: Point): boolean {
  return at.x >= rect.x && at.x <= rect.x + rect.width && at.y >= rect.y && at.y <= rect.y + rect.height;
}

/** The title shown for a state (frames show the composite title). */
function getShownTitle(node: StateNode): string {
  return node.composite ? getCompositeTitle(node) : getStateTitle(node);
}

export const StatePane = forwardRef<PaneHandle, PaneProps & { diagram: StateDiagram }>(function StatePane(props, ref) {
  const { doc, diagram, canvasRef, showToast, showInText } = props;
  const { positions } = doc;
  const boxes = useMemo(() => createStateBoxes(diagram), [diagram]);
  const rects = useMemo(() => computeStateRects(diagram, boxes, positions), [diagram, boxes, positions]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [inlineEdit, setInlineEdit] = useState<InlineEdit | null>(null);
  const edit = useTextEdit(doc, parseStateDiagram);

  useEffect(() => {
    if (!selection) return;
    const exists =
      selection.type === "state"
        ? !!findState(diagram, selection.id)
        : selection.type === "transition"
          ? diagram.transitions.some((t) => t.id === selection.id)
          : diagram.notes.some((n) => n.id === selection.id);
    if (!exists) setSelection(null);
  }, [diagram, selection]);

  const getTitle = useCallback(
    (key: string): string => {
      const node = findState(diagram, key);
      if (!node) return key;
      if (node.kind === "start") return "Start";
      if (node.kind === "end") return "End";
      return getShownTitle(node);
    },
    [diagram],
  );

  /** The innermost composite state whose frame contains `at`, or null for the top level. */
  const findCompositeAt = useCallback(
    (at: Point, excluding?: string): string | null => {
      let best: { key: string; area: number } | null = null;
      for (const node of diagram.states) {
        if (!node.composite || node.key === excluding) continue;
        const r = rects.get(node.key);
        if (!r || !checkContains(r, at)) continue;
        const area = r.width * r.height;
        if (!best || area < best.area) best = { key: node.key, area };
      }
      return best?.key ?? null;
    },
    [diagram, rects],
  );

  /* -------------------------------------------------------------- */
  /* Edits                                                           */
  /* -------------------------------------------------------------- */

  const addStateAt = useCallback(
    (at: Point | null, parent: string | null) => {
      const id = createUniqueStateId(diagram);
      const center = at ?? canvasRef.current?.getVisibleCenter() ?? { x: 0, y: 0 };
      const pos = { x: Math.round(center.x - 48), y: Math.round(center.y - 19) };
      edit((t, d) => addState(t, d, id, parent), { ...positions, [id]: pos });
      setSelection({ type: "state", id });
      setInlineEdit({ kind: "title", id });
      props.showDiagram();
    },
    [diagram, positions, edit, canvasRef, props],
  );

  const renameStateId = useCallback(
    (key: string, value: string): boolean => {
      const node = findState(diagram, key);
      const name = value.trim();
      if (!node || name === node.name) return true;
      if (!checkValidStateId(name)) {
        showToast("A state id has letters, digits and _ only. Put other text into the display name.");
        return false;
      }
      if (findState(diagram, name)) {
        showToast(`There is already a state named ${name}.`);
        return false;
      }
      edit((t, d) => renameState(t, findState(d, key)!, name), renameStatePositionKeys(positions, key, name));
      setSelection({ type: "state", id: name });
      return true;
    },
    [diagram, positions, edit, showToast],
  );

  /** Change what the title shows: the label, a lone description, or (for a plain id) the id or a new label. */
  const setTitle = useCallback(
    (key: string, value: string): boolean => {
      const node = findState(diagram, key);
      const v = decodeLineBreaks(value).trim();
      if (!node || !v) return false;
      if (v === getShownTitle(node)) return true;
      if (node.label) {
        edit((t, d) => setStateLabel(t, findState(d, key)!, v));
        return true;
      }
      if (node.descriptions.length === 1 || (node.composite && node.descriptions.length)) {
        edit((t, d) => updateDescription(t, findState(d, key)!.descriptions[0], v));
        return true;
      }
      if (checkValidStateId(v)) return renameStateId(key, v);
      edit((t, d) => setStateLabel(t, findState(d, key)!, v));
      return true;
    },
    [diagram, edit, renameStateId],
  );

  const deleteSelection = useCallback((): boolean => {
    if (!selection) return false;
    const { type, id } = selection;
    if (type === "state") edit((t, d) => deleteState(t, d, findState(d, id)!));
    else if (type === "transition") edit((t, d) => deleteTransition(t, d.transitions.find((x) => x.id === id)!));
    else edit((t, d) => deleteNote(t, d.notes.find((n) => n.id === id)!));
    setSelection(null);
    canvasRef.current?.focus();
    return true;
  }, [selection, edit, canvasRef]);

  const connect = useCallback(
    (from: string, to: string | null, at: Point) => {
      if (to) {
        const next = edit((t, d) => addTransition(t, d, from, to));
        const created = next.transitions.filter((t) => t.from === from && t.to === to).pop();
        if (created) {
          setSelection({ type: "transition", id: created.id });
          setInlineEdit({ kind: "transition", id: created.id });
        }
        return;
      }
      const id = createUniqueStateId(diagram);
      const parent = findCompositeAt(at);
      const pos = { x: Math.round(at.x - 48), y: Math.round(at.y - 19) };
      edit(
        (t, d) => {
          const withState = addState(t, d, id, parent);
          return addTransition(withState, parseStateDiagram(withState), from, id);
        },
        { ...positions, [id]: pos },
      );
      setSelection({ type: "state", id });
      setInlineEdit({ kind: "title", id });
    },
    [diagram, positions, edit, findCompositeAt],
  );

  const addNoteFor = useCallback(
    (key: string | null) => {
      const node = key ? findState(diagram, key) : undefined;
      if (!node || node.kind === "start" || node.kind === "end") {
        showToast("Select a state first: a note in a state diagram belongs to a state.");
        return;
      }
      const next = edit((t, d) => addNote(t, d, findState(d, node.key)!, "right", "Note"));
      const created = next.notes.filter((n) => n.target === node.key).pop();
      if (created) {
        setSelection({ type: "note", id: created.id });
        setInlineEdit({ kind: "note", id: created.id });
      }
    },
    [diagram, edit, showToast],
  );

  const arrangeAll = useCallback(() => {
    doc.commitPositions(computeStateAutoLayout(diagram, boxes));
    requestAnimationFrame(() => canvasRef.current?.fit());
  }, [doc, diagram, boxes, canvasRef]);

  /* -------------------------------------------------------------- */
  /* In-place editing                                                */
  /* -------------------------------------------------------------- */

  const getInlineValue = useCallback(
    (target: InlineEdit): string => {
      if (target.kind === "title") {
        const node = findState(diagram, target.id);
        return node ? encodeLineBreaks(getShownTitle(node)) : "";
      }
      if (target.kind === "description") return encodeLineBreaks(findState(diagram, target.id)?.descriptions[target.index!]?.text ?? "");
      if (target.kind === "transition") return encodeLineBreaks(diagram.transitions.find((t) => t.id === target.id)?.label ?? "");
      return diagram.notes.find((n) => n.id === target.id)?.text ?? "";
    },
    [diagram],
  );

  const commitInline = useCallback(
    (target: InlineEdit, value: string) => {
      setInlineEdit(null);
      if (target.kind === "title") setTitle(target.id, value);
      else if (target.kind === "description") edit((t, d) => updateDescription(t, findState(d, target.id)!.descriptions[target.index!], decodeLineBreaks(value)));
      else if (target.kind === "transition") edit((t, d) => updateTransitionLabel(t, d.transitions.find((x) => x.id === target.id)!, decodeLineBreaks(value)));
      else edit((t, d) => updateNote(t, d, d.notes.find((n) => n.id === target.id)!, { text: value }));
      requestAnimationFrame(() => canvasRef.current?.focus());
    },
    [edit, setTitle, canvasRef],
  );

  const onDoubleClick = useCallback(
    (target: Selection | null, element: Element, at: Point, currentRects: Map<string, Rect>) => {
      if (!target) return addStateAt(at, findCompositeAt(at));
      if (target.type === "note") return setInlineEdit({ kind: "note", id: target.id });
      if (target.type === "transition") return setInlineEdit({ kind: "transition", id: target.id });
      const node = findState(diagram, target.id);
      const rect = currentRects.get(target.id);
      if (!node || !rect) return;
      if (node.composite) {
        // The header edits the title; the space below adds a state inside.
        if (at.y <= rect.y + FRAME_HEADER) return setInlineEdit({ kind: "title", id: node.key });
        return addStateAt(at, node.key);
      }
      if (node.kind !== "state") return;
      const index = element.closest("[data-description-index]")?.getAttribute("data-description-index");
      if (index != null) {
        // Shown lines are the descriptions unless a lone description is the title.
        return setInlineEdit({ kind: "description", id: node.key, index: Number(index) });
      }
      setInlineEdit({ kind: "title", id: node.key });
    },
    [diagram, addStateAt, findCompositeAt],
  );

  /* -------------------------------------------------------------- */
  /* Keyboard                                                        */
  /* -------------------------------------------------------------- */

  useImperativeHandle(ref, () => ({
    addShape: () => {
      const parent = selection?.type === "state" && findState(diagram, selection.id)?.composite ? selection.id : null;
      const frame = parent ? rects.get(parent) : undefined;
      addStateAt(frame ? { x: frame.x + frame.width / 2, y: frame.y + frame.height - 30 } : null, parent);
    },
    editSelection: () => {
      if (!selection) return false;
      if (selection.type === "state") {
        const node = findState(diagram, selection.id);
        if (node && (node.kind === "state" || node.composite)) setInlineEdit({ kind: "title", id: selection.id });
        else document.querySelector<HTMLElement>(".inspector button, .inspector input")?.focus();
      } else setInlineEdit({ kind: selection.type, id: selection.id });
      return true;
    },
    deleteSelection,
    moveSelection: (dx, dy) => {
      if (!selection || selection.type === "transition") return false;
      const r = rects.get(selection.id);
      if (!r) return true;
      doc.commitPositions(moveStateShape(diagram, boxes, positions, selection.id, { x: r.x + dx, y: r.y + dy }));
      canvasRef.current?.reveal(selection.id);
      return true;
    },
    arrange: arrangeAll,
    clearSelection: () => {
      setInlineEdit(null);
      setSelection(null);
    },
  }));

  /* -------------------------------------------------------------- */
  /* Canvas                                                          */
  /* -------------------------------------------------------------- */

  const mode = useMemo<CanvasMode>(
    () => ({
      ariaLabel: "State diagram. Double-click to add a state; drag the handle of a selected state to another state to add a transition.",
      emptyHint: (
        <>
          <p>Nothing to draw yet.</p>
          <p>
            Double-click here to add a state, or write <code>[*] --&gt; Idle</code> in the text.
          </p>
        </>
      ),
      isEmpty: diagram.states.length === 0,
      computeRects: (override) => (override ? computeStateRects(diagram, boxes, positions, override) : rects),
      renderDrawing: (current, sel) => <StateSvg diagram={diagram} boxes={boxes} rects={current} selection={sel} />,
      findTarget: (element) => findDataTarget(element, TARGETS),
      checkDraggable: (target) => target.type !== "transition",
      getHandle: (sel, current) => {
        if (sel.type !== "state") return null;
        const node = findState(diagram, sel.id);
        const r = current.get(sel.id);
        if (!node || !r || node.kind === "end") return null;
        const y = node.composite ? r.y + FRAME_HEADER / 2 : r.y + Math.min(r.height / 2, 24);
        return { id: sel.id, x: r.x + r.width + 14, y, title: "Drag to another state to add a transition, or to empty space to create a connected state" };
      },
      findDropTarget: (at, from, current) => {
        // The smallest shape under the pointer: a state inside a frame wins over the frame.
        let best: { key: string; area: number } | null = null;
        for (const node of diagram.states) {
          const r = current.get(node.key);
          if (!r || !checkContains(r, at)) continue;
          const area = r.width * r.height;
          if (!best || area < best.area) best = { key: node.key, area };
        }
        if (!best) return null;
        if (best.key === from) return undefined;
        const target = findState(diagram, best.key)!;
        if (target.kind === "start") return undefined;
        // Released inside the frame the source is in: empty space there, not the frame.
        if (target.composite && checkHasChildren(diagram, target.key) && checkInside(diagram, from, target.key)) return null;
        return best.key;
      },
      getInlineGeometry: (e, current) => {
        const r = current.get(e.id);
        if (e.kind === "note") return r ? { x: r.x, y: r.y, width: Math.max(r.width, 200), height: Math.max(r.height, 60), fontSize: 12.5, label: "Note text", multiline: true } : null;
        if (e.kind === "transition") {
          const g = computeRelationGeometry(createTransitionRelations(diagram), current, (id, rect, a, b) => clipToShape(boxes.get(id), rect, a, b)).find((x) => x.id === e.id);
          if (!g) return null;
          const p = g.label ?? g.mid;
          return { x: p.x - 90, y: p.y - 11, width: 180, height: 22, fontSize: 12, label: "Transition label", placeholder: "event [guard] / action" };
        }
        if (!r) return null;
        const node = findState(diagram, e.id);
        if (e.kind === "description") {
          return { x: r.x + 8, y: r.y + STATE_DIVIDER + 19 + (e.index ?? 0) * STATE_LINE_HEIGHT - 15, width: Math.max(r.width - 8, 180), height: 22, fontSize: 13, label: "Description" };
        }
        const top = node?.composite ? r.y + 5 : r.y + STATE_TITLE_BASELINE - 16;
        return { x: r.x, y: top, width: Math.max(r.width, 160), height: 22, fontSize: 14, label: "State name", className: "is-title" };
      },
    }),
    [diagram, boxes, positions, rects],
  );

  /* -------------------------------------------------------------- */
  /* Inspectors                                                      */
  /* -------------------------------------------------------------- */

  const selectedState = selection?.type === "state" ? findState(diagram, selection.id) : undefined;
  const selectedTransition = selection?.type === "transition" ? diagram.transitions.find((t) => t.id === selection.id) : undefined;
  const selectedNote = selection?.type === "note" ? diagram.notes.find((n) => n.id === selection.id) : undefined;
  const close = (): void => setSelection(null);
  const checkEndPoint = (node: StateNode, role: "start" | "end"): boolean =>
    diagram.transitions.some((t) => {
      const other = findState(diagram, role === "start" ? t.from : t.to);
      return other?.kind === role && (role === "start" ? t.to : t.from) === node.key;
    });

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
        onMove={(id, pos) => doc.commitPositions(moveStateShape(diagram, boxes, positions, id, pos))}
        onDoubleClick={onDoubleClick}
        onConnect={connect}
        onInlineEditChange={setInlineEdit}
        onInlineCommit={commitInline}
        getInlineValue={getInlineValue}
      />
      <div className="canvas-tools" role="toolbar" aria-label="Diagram tools">
        <button type="button" className="btn" onClick={() => addStateAt(null, null)} title="Add a state (N)">
          <IconState /> <span className="label">State</span>
        </button>
        <button type="button" className="btn" onClick={() => addNoteFor(selectedState?.key ?? null)} title={selectedState ? `Add a note for ${getTitle(selectedState.key)}` : "Add a note for the selected state"}>
          <IconNote /> <span className="label">Note</span>
        </button>
        <button type="button" className="btn" onClick={arrangeAll} title="Arrange everything automatically (L)">
          <IconLayout /> <span className="label">Arrange</span>
        </button>
      </div>
      {selectedState && (
        <StateInspector
          key={selectedState.key}
          node={selectedState}
          hasChildren={checkHasChildren(diagram, selectedState.key)}
          isInitial={checkEndPoint(selectedState, "start")}
          isFinal={checkEndPoint(selectedState, "end")}
          transitions={diagram.transitions}
          getTitle={getTitle}
          onRename={(value) => renameStateId(selectedState.key, value)}
          onSetLabel={(label) => edit((t, d) => setStateLabel(t, findState(d, selectedState.key)!, label))}
          onSetKind={(kind) => edit((t, d) => setStateKind(t, findState(d, selectedState.key)!, kind))}
          onUpdateDescription={(index, value) => edit((t, d) => updateDescription(t, findState(d, selectedState.key)!.descriptions[index], value))}
          onAddDescription={(value) => edit((t, d) => addDescription(t, d, findState(d, selectedState.key)!, value))}
          onAddEndPoint={(role) => edit((t, d) => addEndPoint(t, d, findState(d, selectedState.key)!, role))}
          onAddChild={() => {
            const frame = rects.get(selectedState.key);
            addStateAt(frame ? { x: frame.x + frame.width / 2, y: frame.y + frame.height + 10 } : null, selectedState.key);
          }}
          onSelectTransition={(id) => setSelection({ type: "transition", id })}
          onAddNote={() => addNoteFor(selectedState.key)}
          onShowInText={() => {
            const span = selectedState.declSpans[0] ?? selectedState.composite?.span ?? selectedState.refs[0];
            if (span) showInText(span.from, span.to);
          }}
          onDelete={deleteSelection}
          onClose={close}
        />
      )}
      {selectedTransition && (
        <TransitionInspector
          key={selectedTransition.id}
          transition={selectedTransition}
          canReverse={checkCanReverseTransition(diagram, selectedTransition)}
          getTitle={getTitle}
          onSetLabel={(label) => edit((t, d) => updateTransitionLabel(t, d.transitions.find((x) => x.id === selectedTransition.id)!, label))}
          onReverse={() => edit((t, d) => reverseTransition(t, d.transitions.find((x) => x.id === selectedTransition.id)!))}
          onSelectState={(key) => setSelection({ type: "state", id: key })}
          onShowInText={() => showInText(selectedTransition.span.from, selectedTransition.span.to)}
          onDelete={deleteSelection}
          onClose={close}
        />
      )}
      {selectedNote && (
        <StateNoteInspector
          key={selectedNote.id}
          note={selectedNote}
          getTitle={getTitle}
          onUpdate={(patch) => edit((t, d) => updateNote(t, d, d.notes.find((n) => n.id === selectedNote.id)!, patch))}
          onShowInText={() => showInText(selectedNote.span.from, selectedNote.span.to)}
          onDelete={deleteSelection}
          onClose={close}
        />
      )}
    </>
  );
});
