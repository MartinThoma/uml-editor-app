/**
 * Side panels for the selection in a state diagram: state (and pseudo-state),
 * transition and note.
 */
import { useState, type ReactNode } from "react";
import type { EditableStateKind } from "../statechart/edits";
import type { StateNode, StateNote, Transition } from "../statechart/model";
import { IconArrowSwap, IconClose, IconPlus, IconTrash } from "./icons";
import { CommitField, CommitTextArea, InspectorPanel } from "./Inspector";
import { decodeLineBreaks, encodeLineBreaks } from "./SequenceInspector";

const KINDS: { kind: EditableStateKind; label: string }[] = [
  { kind: "state", label: "State" },
  { kind: "choice", label: "Choice" },
  { kind: "fork", label: "Fork" },
  { kind: "join", label: "Join" },
];

const PSEUDO_NAMES: Record<string, string> = { start: "Start", end: "End", choice: "Choice", fork: "Fork", join: "Join" };

function ActionButtons({ onShowInText, onDelete, children }: { onShowInText: () => void; onDelete: () => void; children?: ReactNode }) {
  return (
    <>
      {children}
      <button type="button" className="btn" onClick={onShowInText}>
        Show in text
      </button>
      <button type="button" className="btn danger" onClick={onDelete}>
        <IconTrash /> Delete
      </button>
    </>
  );
}

function DescriptionList({ node, onUpdate, onAdd }: { node: StateNode; onUpdate: (index: number, value: string) => void; onAdd: (value: string) => void }) {
  const [adding, setAdding] = useState("");
  return (
    <section className="inspector-section">
      <h3>Descriptions</h3>
      {node.descriptions.length === 0 && <p className="hint">None. Descriptions are lines such as entry / start timer.</p>}
      <ul className="member-list">
        {node.descriptions.map((d, i) => (
          <li key={`${i}:${d.text}`}>
            <CommitField value={encodeLineBreaks(d.text)} label={`Description ${i + 1}`} onCommit={(v) => onUpdate(i, decodeLineBreaks(v))} />
            <button type="button" className="icon-btn small" aria-label={`Delete ${d.text}`} title="Delete" onClick={() => onUpdate(i, "")}>
              <IconClose />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="member-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (!adding.trim()) return;
          onAdd(decodeLineBreaks(adding));
          setAdding("");
        }}
      >
        <input className="field" value={adding} placeholder="e.g. entry / start timer" aria-label="New description" onChange={(e) => setAdding(e.target.value)} />
        <button type="submit" className="icon-btn small" aria-label="Add description" title="Add" disabled={!adding.trim()}>
          <IconPlus />
        </button>
      </form>
    </section>
  );
}

export interface StateInspectorProps {
  node: StateNode;
  /** Whether it has states inside (drawn as a frame). */
  hasChildren: boolean;
  isInitial: boolean;
  isFinal: boolean;
  transitions: Transition[];
  getTitle: (key: string) => string;
  onRename: (id: string) => boolean;
  onSetLabel: (label: string) => void;
  onSetKind: (kind: EditableStateKind) => void;
  onUpdateDescription: (index: number, value: string) => void;
  onAddDescription: (value: string) => void;
  onAddEndPoint: (role: "start" | "end") => void;
  onAddChild: () => void;
  onSelectTransition: (id: string) => void;
  onAddNote: () => void;
  onShowInText: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function StateInspector(props: StateInspectorProps) {
  const { node } = props;
  const pseudo = node.kind !== "state";
  const isComposite = !!node.composite;
  const eyebrow = isComposite ? "Composite state" : pseudo ? PSEUDO_NAMES[node.kind] : "State";
  const isPoint = node.kind === "start" || node.kind === "end";
  const related = props.transitions.filter((t) => t.from === node.key || t.to === node.key);
  return (
    <InspectorPanel
      eyebrow={eyebrow}
      label={`${eyebrow} ${node.name}`}
      onClose={props.onClose}
      actions={
        <ActionButtons onShowInText={props.onShowInText} onDelete={props.onDelete}>
          {!isPoint && (
            <button type="button" className="btn" onClick={props.onAddNote}>
              Add note
            </button>
          )}
        </ActionButtons>
      }
    >
      {isPoint ? (
        <p className="hint">
          {node.kind === "start" ? "The initial pseudo-state" : "The final state"}
          {node.parent ? ` inside ${props.getTitle(node.parent)}` : ""}, written <code>[*]</code>.
        </p>
      ) : (
        <>
          <CommitField value={node.name} label="State id" className="name-field" onCommit={props.onRename} />
          <label className="field-label">
            Display name
            <CommitField value={node.label ?? ""} label="Display name" placeholder={`Same as the id (${node.name})`} onCommit={(v) => props.onSetLabel(v)} />
          </label>
          {!isComposite && (
            <div className="segmented" role="radiogroup" aria-label="Kind">
              {KINDS.map((k) => (
                <button key={k.kind} type="button" role="radio" aria-checked={node.kind === k.kind} className={node.kind === k.kind ? "is-on" : ""} onClick={() => props.onSetKind(k.kind)}>
                  {k.label}
                </button>
              ))}
            </div>
          )}
          {!pseudo && <DescriptionList node={node} onUpdate={props.onUpdateDescription} onAdd={props.onAddDescription} />}
          <div className="button-row">
            {!props.isInitial && (
              <button type="button" className="btn" onClick={() => props.onAddEndPoint("start")} title="Add [*] --> this state">
                Make initial
              </button>
            )}
            {!props.isFinal && (
              <button type="button" className="btn" onClick={() => props.onAddEndPoint("end")} title="Add this state --> [*]">
                Make final
              </button>
            )}
            {isComposite && (
              <button type="button" className="btn" onClick={props.onAddChild}>
                Add state inside
              </button>
            )}
          </div>
          {isComposite && !props.hasChildren && <p className="hint">An empty composite state. Add states inside it here or in the text.</p>}
        </>
      )}
      <section className="inspector-section">
        <h3>Transitions</h3>
        {related.length === 0 && <p className="hint">None. Drag the round handle next to the state to another state.</p>}
        <ul className="relation-list">
          {related.map((t) => (
            <li key={t.id}>
              <button type="button" className="link-btn" onClick={() => props.onSelectTransition(t.id)}>
                {t.from === node.key ? `→ ${props.getTitle(t.to)}` : `← ${props.getTitle(t.from)}`}
                {t.label ? ` (${t.label.replace(/\n/g, " ")})` : ""}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </InspectorPanel>
  );
}

export interface TransitionInspectorProps {
  transition: Transition;
  canReverse: boolean;
  getTitle: (key: string) => string;
  onSetLabel: (label: string) => void;
  onReverse: () => void;
  onSelectState: (key: string) => void;
  onShowInText: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function TransitionInspector(props: TransitionInspectorProps) {
  const t = props.transition;
  return (
    <InspectorPanel
      eyebrow="Transition"
      label="Transition"
      onClose={props.onClose}
      actions={
        <ActionButtons onShowInText={props.onShowInText} onDelete={props.onDelete}>
          {props.canReverse && (
            <button type="button" className="btn" onClick={props.onReverse} title="Swap source and target">
              <IconArrowSwap /> Reverse
            </button>
          )}
        </ActionButtons>
      }
    >
      <p className="relation-sentence">
        <button type="button" className="link-btn" onClick={() => props.onSelectState(t.from)}>
          {props.getTitle(t.from)}
        </button>{" "}
        <span className="muted">→</span>{" "}
        <button type="button" className="link-btn" onClick={() => props.onSelectState(t.to)}>
          {props.getTitle(t.to)}
        </button>
      </p>
      <label className="field-label">
        Label
        <CommitField value={encodeLineBreaks(t.label ?? "")} label="Transition label" placeholder="e.g. paid [amount > 0] / ship" onCommit={(v) => props.onSetLabel(decodeLineBreaks(v))} />
      </label>
      <p className="hint">The label usually reads event [guard] / action.</p>
    </InspectorPanel>
  );
}

export interface StateNoteInspectorProps {
  note: StateNote;
  getTitle: (key: string) => string;
  onUpdate: (patch: { side?: "left" | "right"; text?: string }) => void;
  onShowInText: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function StateNoteInspector(props: StateNoteInspectorProps) {
  const n = props.note;
  return (
    <InspectorPanel eyebrow={`Note for ${props.getTitle(n.target)}`} label="Note" onClose={props.onClose} actions={<ActionButtons onShowInText={props.onShowInText} onDelete={props.onDelete} />}>
      <div className="segmented" role="radiogroup" aria-label="Side">
        {(["left", "right"] as const).map((side) => (
          <button key={side} type="button" role="radio" aria-checked={n.side === side} className={n.side === side ? "is-on" : ""} onClick={() => props.onUpdate({ side })}>
            {side === "left" ? "Left of" : "Right of"}
          </button>
        ))}
      </div>
      <label className="field-label">
        Text
        <CommitTextArea value={n.text} label="Note text" onCommit={(text) => props.onUpdate({ text })} />
      </label>
      <p className="hint">The side is what Mermaid uses; here you can drag the note anywhere.</p>
    </InspectorPanel>
  );
}
