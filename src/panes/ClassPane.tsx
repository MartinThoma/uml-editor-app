/**
 * The diagram pane for class diagrams: canvas, tools and inspector.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useState } from "react";
import { DiagramCanvas, type CanvasMode, type InlineEdit, type Selection } from "../canvas/DiagramCanvas";
import { createRects, DiagramSvg } from "../canvas/DiagramSvg";
import { computeAutoLayout, createShapeBoxes, renamePositionKeys, type Point, type Rect } from "../layout/layout";
import type { ClassBox } from "../layout/metrics";
import { IconClass, IconLayout, IconNote } from "../ui/icons";
import { ClassInspector, NoteInspector, RelationInspector } from "../ui/Inspector";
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
} from "../uml/edits";
import type { Diagram } from "../uml/model";
import { parseDiagram } from "../uml/parser";
import { findDataTarget, useTextEdit, type PaneHandle, type PaneProps } from "./shared";

const TARGETS = { "data-class-id": "class", "data-note-id": "note", "data-relation-id": "relation" };

/** Where the in-place editor for a class title, member or note goes. */
function getClassInlineGeometry(edit: InlineEdit, boxes: ReturnType<typeof createShapeBoxes>, rects: Map<string, Rect>) {
  const rect = rects.get(edit.id);
  const box = boxes.get(edit.id);
  if (!rect || !box) return null;
  if (box.kind !== "class") {
    return { x: rect.x, y: rect.y, width: Math.max(rect.width, 200), height: Math.max(rect.height, 60), fontSize: 13, label: "Note text", multiline: true };
  }
  let top = rect.y;
  let fontSize = 13;
  let className: string | undefined;
  let label = "Member";
  let placeholder: string | undefined;
  if (edit.kind === "title") {
    top = rect.y + box.titleBaseline - 16;
    fontSize = 14;
    className = "is-title";
    label = "Class name";
    placeholder = "Class name";
  } else if (edit.kind === "member") {
    const member = box.sections.flatMap((s) => s.members).find((m) => m.index === edit.index);
    top = rect.y + (member ? member.baseline - 15 : box.headerHeight);
  } else if (edit.kind === "new-member") {
    const section = box.sections.find((s) => s.members[0]?.member.kind === edit.memberKind) ?? box.sections[edit.memberKind === "method" ? box.sections.length - 1 : 0];
    top = rect.y + (section ? section.top + section.height - 4 : box.height);
    label = `New ${edit.memberKind}`;
    placeholder = edit.memberKind === "method" ? "+method(arg Type) Return" : "+Type name";
  }
  return { x: rect.x, y: top, width: Math.max(rect.width, 180), height: 22, fontSize, label, placeholder, className };
}

export const ClassPane = forwardRef<PaneHandle, PaneProps & { diagram: Diagram }>(function ClassPane(props, ref) {
  const { doc, diagram, canvasRef, showToast, showInText } = props;
  const { text, positions } = doc;
  const boxes = useMemo(() => createShapeBoxes(diagram), [diagram]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [inlineEdit, setInlineEdit] = useState<InlineEdit | null>(null);
  const edit = useTextEdit(doc, parseDiagram);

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

  const addClassAt = useCallback(
    (at: Point | null) => {
      const name = createUniqueClassName(diagram);
      const center = at ?? canvasRef.current?.getVisibleCenter() ?? { x: 0, y: 0 };
      const pos = { x: Math.round(center.x - 60), y: Math.round(center.y - 30) };
      edit((t, d) => addClass(t, d, name), { ...positions, [name]: pos });
      setSelection({ type: "class", id: name });
      setInlineEdit({ kind: "title", id: name });
      props.showDiagram();
    },
    [diagram, edit, positions, canvasRef, props],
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
  }, [selection, edit, canvasRef]);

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
      edit(
        (t, d) => {
          const withClass = addClass(t, d, name);
          return addRelation(withClass, parseDiagram(withClass), from, name);
        },
        { ...positions, [name]: pos },
      );
      setSelection({ type: "class", id: name });
      setInlineEdit({ kind: "title", id: name });
    },
    [diagram, positions, edit],
  );

  const commitInline = useCallback(
    (target: InlineEdit, value: string) => {
      setInlineEdit(null);
      if (target.kind === "title") renameSelected(target.id, value);
      else if (target.kind === "member") edit((t, d) => updateMember(t, findClass(d, target.id)!.members[target.index!], value));
      else if (target.kind === "new-member") {
        const line = value.trim();
        if (line) edit((t, d) => addMember(t, d, findClass(d, target.id)!, target.memberKind === "method" && !line.includes("(") ? `${line}()` : line));
      } else if (target.kind === "note") edit((t, d) => updateNote(t, d.notes.find((n) => n.id === target.id)!, value));
      requestAnimationFrame(() => canvasRef.current?.focus());
    },
    [edit, renameSelected, canvasRef],
  );

  const getInlineValue = useCallback(
    (target: InlineEdit): string => {
      if (target.kind === "title") return target.id;
      if (target.kind === "new-member") return "";
      if (target.kind === "note") return diagram.notes.find((n) => n.id === target.id)?.text ?? "";
      const member = findClass(diagram, target.id)?.members[target.index!];
      return member ? getMemberSource(text, member) : "";
    },
    [diagram, text],
  );

  const onDoubleClick = useCallback(
    (target: Selection | null, element: Element, at: Point, rects: Map<string, Rect>) => {
      if (!target) return addClassAt(at);
      if (target.type === "note") return setInlineEdit({ kind: "note", id: target.id });
      if (target.type !== "class") return;
      const memberIndex = element.closest("[data-member-index]")?.getAttribute("data-member-index");
      if (memberIndex != null) return setInlineEdit({ kind: "member", id: target.id, index: Number(memberIndex) });
      const box = boxes.get(target.id) as ClassBox;
      const rect = rects.get(target.id)!;
      const localY = at.y - rect.y;
      if (localY <= box.headerHeight) return setInlineEdit({ kind: "title", id: target.id });
      // Double-click on a compartment's empty space adds a member to it.
      const section = box.sections.findIndex((s) => localY >= s.top && localY <= s.top + s.height);
      const isMethodSection = section >= 0 && (box.sections[section].members[0]?.member.kind === "method" || (section === 1 && box.sections.length === 2));
      setInlineEdit({ kind: "new-member", id: target.id, memberKind: isMethodSection ? "method" : "attribute" });
    },
    [boxes, addClassAt],
  );

  const arrangeAll = useCallback(() => {
    doc.commitPositions(computeAutoLayout(diagram, boxes));
    requestAnimationFrame(() => canvasRef.current?.fit());
  }, [doc, diagram, boxes, canvasRef]);

  const addNoteFor = useCallback(
    (target: string | null) => {
      const created = edit((t, d) => addNote(t, d, "Note", target)).notes.at(-1);
      if (created) {
        setSelection({ type: "note", id: created.id });
        setInlineEdit({ kind: "note", id: created.id });
      }
    },
    [edit],
  );

  useImperativeHandle(ref, () => ({
    addShape: () => addClassAt(null),
    editSelection: () => {
      if (!selection) return false;
      if (selection.type === "class") setInlineEdit({ kind: "title", id: selection.id });
      else if (selection.type === "note") setInlineEdit({ kind: "note", id: selection.id });
      else document.querySelector<HTMLSelectElement>(".inspector select")?.focus();
      return true;
    },
    deleteSelection: () => {
      if (!selection) return false;
      deleteSelection();
      return true;
    },
    moveSelection: (dx, dy) => {
      if (!selection || selection.type === "relation") return false;
      const p = positions[selection.id];
      if (!p) return true;
      doc.commitPositions({ ...positions, [selection.id]: { x: p.x + dx, y: p.y + dy } });
      canvasRef.current?.reveal(selection.id);
      return true;
    },
    arrange: arrangeAll,
    clearSelection: () => {
      setInlineEdit(null);
      setSelection(null);
    },
  }));

  const mode = useMemo<CanvasMode>(
    () => ({
      ariaLabel: "Class diagram. Double-click to add a class; drag the handle of a selected class to another class to connect them.",
      emptyHint: (
        <>
          <p>Nothing to draw yet.</p>
          <p>
            Double-click here to add a class, or write <code>class Customer</code> in the text.
          </p>
        </>
      ),
      isEmpty: boxes.size === 0,
      computeRects: (override) => createRects(boxes, positions, override),
      renderDrawing: (rects, sel) => <DiagramSvg diagram={diagram} boxes={boxes} rects={rects} selection={sel} />,
      findTarget: (element) => findDataTarget(element, TARGETS),
      checkDraggable: (target) => target.type !== "relation",
      getHandle: (sel, rects) => {
        const r = sel.type === "class" ? rects.get(sel.id) : undefined;
        return r ? { id: sel.id, x: r.x + r.width + 14, y: r.y + Math.min(r.height / 2, 40), title: "Drag to another class to connect, or to empty space to create a connected class" } : null;
      },
      findDropTarget: (at, from, rects) => {
        const inside = (r: Rect): boolean => at.x >= r.x && at.x <= r.x + r.width && at.y >= r.y && at.y <= r.y + r.height;
        const hit = [...rects].reverse().find(([id, r]) => !id.startsWith("note:") && inside(r));
        if (hit && hit[0] !== from) return hit[0];
        const fromRect = rects.get(from);
        if (!hit && !(fromRect && inside(fromRect))) return null;
        return undefined;
      },
      getInlineGeometry: (e, rects) => getClassInlineGeometry(e, boxes, rects),
    }),
    [boxes, positions, diagram],
  );

  const selectedClass = selection?.type === "class" ? findClass(diagram, selection.id) : undefined;
  const selectedRelation = selection?.type === "relation" ? diagram.relations.find((r) => r.id === selection.id) : undefined;
  const selectedNote = selection?.type === "note" ? diagram.notes.find((n) => n.id === selection.id) : undefined;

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
        onMove={(id, pos) => doc.commitPositions({ ...positions, [id]: pos })}
        onDoubleClick={onDoubleClick}
        onConnect={connect}
        onInlineEditChange={setInlineEdit}
        onInlineCommit={commitInline}
        getInlineValue={getInlineValue}
      />
      <div className="canvas-tools" role="toolbar" aria-label="Diagram tools">
        <button type="button" className="btn" onClick={() => addClassAt(null)} title="Add a class (N)">
          <IconClass /> <span className="label">Class</span>
        </button>
        <button type="button" className="btn" onClick={() => addNoteFor(selectedClass?.name ?? null)} title={selectedClass ? `Add a note for ${selectedClass.name}` : "Add a note"}>
          <IconNote /> <span className="label">Note</span>
        </button>
        <button type="button" className="btn" onClick={arrangeAll} title="Arrange everything automatically (L)">
          <IconLayout /> <span className="label">Arrange</span>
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
          onAddNote={() => addNoteFor(selectedClass.name)}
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
          onSwap={() => edit((t, d) => swapRelationEnds(t, d.relations.find((r) => r.id === selectedRelation.id)!))}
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
    </>
  );
});
