/**
 * Side panels for the selection in a sequence diagram: participant, message,
 * note and block. Like the class inspector, everything the canvas does by
 * pointer is reachable here by keyboard.
 */
import { useState } from "react";
import { ARROW_CHOICES, BLOCK_CHOICES, checkCanSetBlockKind } from "../sequence/edits";
import type { Block, BlockKind, Message, NotePlacement, Participant, ParticipantKind, SequenceNote } from "../sequence/model";
import { IconArrowSwap, IconTrash } from "./icons";
import { CommitField, CommitTextArea, InspectorPanel } from "./Inspector";

/** Line breaks are `<br>` in one-line fields. */
export function encodeLineBreaks(text: string): string {
  return text.replace(/\n/g, "<br>");
}

export function decodeLineBreaks(text: string): string {
  return text.replace(/<br\s*\/?>/gi, "\n");
}

function ShowInTextButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn" onClick={onClick}>
      Show in text
    </button>
  );
}

function DeleteButton({ onClick, label = "Delete" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="btn danger" onClick={onClick}>
      <IconTrash /> {label}
    </button>
  );
}

/** Pick a block kind to put around the selection. */
function WrapPicker({ onWrap }: { onWrap: (kind: BlockKind) => void }) {
  const [kind, setKind] = useState<BlockKind>("loop");
  return (
    <div className="button-row">
      <select className="field" value={kind} aria-label="Frame kind" onChange={(e) => setKind(e.target.value as BlockKind)}>
        {BLOCK_CHOICES.map((c) => (
          <option key={c.kind} value={c.kind}>
            {c.label}
          </option>
        ))}
      </select>
      <button type="button" className="btn" onClick={() => onWrap(kind)}>
        Put in frame
      </button>
    </div>
  );
}

export interface ParticipantInspectorProps {
  participant: Participant;
  index: number;
  count: number;
  messageCount: number;
  onRename: (id: string) => boolean;
  onSetLabel: (label: string) => void;
  onSetKind: (kind: ParticipantKind) => void;
  onMove: (direction: -1 | 1) => void;
  onAddNote: () => void;
  onShowInText: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function ParticipantInspector(props: ParticipantInspectorProps) {
  const p = props.participant;
  const noun = p.kind === "actor" ? "Actor" : "Participant";
  return (
    <InspectorPanel
      eyebrow={noun}
      label={`${noun} ${p.id}`}
      onClose={props.onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={props.onAddNote}>
            Add note
          </button>
          <ShowInTextButton onClick={props.onShowInText} />
          <DeleteButton onClick={props.onDelete} />
        </>
      }
    >
      <CommitField value={p.id} label={`${noun} id`} className="name-field" onCommit={props.onRename} />
      <label className="field-label">
        Display name
        <CommitField value={encodeLineBreaks(p.label ?? "")} label="Display name" placeholder={`Same as the id (${p.id})`} onCommit={(v) => props.onSetLabel(decodeLineBreaks(v))} />
      </label>
      <div className="segmented" role="radiogroup" aria-label="Shape">
        {(["participant", "actor"] as const).map((kind) => (
          <button key={kind} type="button" role="radio" aria-checked={p.kind === kind} className={p.kind === kind ? "is-on" : ""} onClick={() => props.onSetKind(kind)}>
            {kind === "actor" ? "Actor" : "Box"}
          </button>
        ))}
      </div>
      {p.type && <p className="hint">Type «{p.type}» is kept as written.</p>}
      <div className="button-row">
        <button type="button" className="btn" disabled={props.index === 0} onClick={() => props.onMove(-1)} title="Move left (←)">
          ← Move left
        </button>
        <button type="button" className="btn" disabled={props.index === props.count - 1} onClick={() => props.onMove(1)} title="Move right (→)">
          Move right →
        </button>
      </div>
      <p className="hint">
        {props.messageCount === 0
          ? "No messages yet. Drag the round handle below the box to another lifeline to send one."
          : `${props.messageCount} message${props.messageCount === 1 ? "" : "s"}. Deleting the participant deletes them too.`}
      </p>
    </InspectorPanel>
  );
}

export interface MessageInspectorProps {
  message: Message;
  getTitle: (id: string) => string;
  onUpdate: (patch: { token?: string; activate?: boolean; deactivate?: boolean; text?: string }) => void;
  onReverse: () => void;
  onMove: (direction: -1 | 1) => void;
  onWrap: (kind: BlockKind) => void;
  onSelectParticipant: (id: string) => void;
  onShowInText: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function MessageInspector(props: MessageInspectorProps) {
  const m = props.message;
  const activation = m.activate ? "activate" : m.deactivate ? "deactivate" : "none";
  const knownArrow = ARROW_CHOICES.some((c) => c.token === m.arrow.token);
  return (
    <InspectorPanel
      eyebrow="Message"
      label="Message"
      onClose={props.onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={props.onReverse} title="Swap sender and receiver">
            <IconArrowSwap /> Reverse
          </button>
          <ShowInTextButton onClick={props.onShowInText} />
          <DeleteButton onClick={props.onDelete} />
        </>
      }
    >
      <p className="relation-sentence">
        <button type="button" className="link-btn" onClick={() => props.onSelectParticipant(m.from)}>
          {props.getTitle(m.from)}
        </button>{" "}
        <span className="muted">→</span>{" "}
        <button type="button" className="link-btn" onClick={() => props.onSelectParticipant(m.to)}>
          {props.getTitle(m.to)}
        </button>
      </p>
      <label className="field-label">
        Text
        <CommitField value={encodeLineBreaks(m.text)} label="Message text" placeholder="e.g. login(user)" onCommit={(v) => props.onUpdate({ text: decodeLineBreaks(v) })} />
      </label>
      <label className="field-label">
        Arrow
        <select className="field" value={m.arrow.token} aria-label="Arrow" onChange={(e) => props.onUpdate({ token: e.target.value })}>
          {!knownArrow && <option value={m.arrow.token}>{m.arrow.token}</option>}
          {ARROW_CHOICES.map((c) => (
            <option key={c.token} value={c.token}>
              {c.label} {c.token}
            </option>
          ))}
        </select>
      </label>
      <label className="field-label">
        Activation
        <select
          className="field"
          value={activation}
          aria-label="Activation"
          onChange={(e) => props.onUpdate({ activate: e.target.value === "activate", deactivate: e.target.value === "deactivate" })}
        >
          <option value="none">None</option>
          <option value="activate">Activate the receiver (+)</option>
          <option value="deactivate">Deactivate the sender (-)</option>
        </select>
      </label>
      <div className="button-row">
        <button type="button" className="btn" onClick={() => props.onMove(-1)} title="Move up (↑)">
          ↑ Earlier
        </button>
        <button type="button" className="btn" onClick={() => props.onMove(1)} title="Move down (↓)">
          ↓ Later
        </button>
      </div>
      <WrapPicker onWrap={props.onWrap} />
    </InspectorPanel>
  );
}

const PLACEMENTS: { placement: NotePlacement; label: string }[] = [
  { placement: "left of", label: "Left of" },
  { placement: "right of", label: "Right of" },
  { placement: "over", label: "Over" },
];

export interface SequenceNoteInspectorProps {
  note: SequenceNote;
  getTitle: (id: string) => string;
  onUpdate: (patch: { placement?: NotePlacement; text?: string }) => void;
  onMove: (direction: -1 | 1) => void;
  onShowInText: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function SequenceNoteInspector(props: SequenceNoteInspectorProps) {
  const n = props.note;
  return (
    <InspectorPanel
      eyebrow={`Note ${n.placement} ${n.targets.map(props.getTitle).join(", ")}`}
      label="Note"
      onClose={props.onClose}
      actions={
        <>
          <ShowInTextButton onClick={props.onShowInText} />
          <DeleteButton onClick={props.onDelete} />
        </>
      }
    >
      <div className="segmented" role="radiogroup" aria-label="Placement">
        {PLACEMENTS.map((p) => (
          <button key={p.placement} type="button" role="radio" aria-checked={n.placement === p.placement} className={n.placement === p.placement ? "is-on" : ""} onClick={() => props.onUpdate({ placement: p.placement })}>
            {p.label}
          </button>
        ))}
      </div>
      <label className="field-label">
        Text
        <CommitTextArea value={n.text} label="Note text" onCommit={(text) => props.onUpdate({ text })} />
      </label>
      <div className="button-row">
        <button type="button" className="btn" onClick={() => props.onMove(-1)} title="Move up (↑)">
          ↑ Earlier
        </button>
        <button type="button" className="btn" onClick={() => props.onMove(1)} title="Move down (↓)">
          ↓ Later
        </button>
      </div>
    </InspectorPanel>
  );
}

export interface BlockInspectorProps {
  block: Block;
  onSetKind: (kind: BlockKind) => void;
  onSetLabel: (label: string) => void;
  onShowInText: () => void;
  onUnwrap: () => void;
  onClose: () => void;
}

export function BlockInspector(props: BlockInspectorProps) {
  const b = props.block;
  const isRect = b.kind === "rect";
  return (
    <InspectorPanel
      eyebrow="Frame"
      label={`Frame ${b.kind}`}
      onClose={props.onClose}
      actions={
        <>
          <ShowInTextButton onClick={props.onShowInText} />
          <DeleteButton onClick={props.onUnwrap} label="Remove frame" />
        </>
      }
    >
      <label className="field-label">
        Kind
        <select className="field" value={b.kind} aria-label="Frame kind" onChange={(e) => props.onSetKind(e.target.value as BlockKind)}>
          {BLOCK_CHOICES.map((c) => (
            <option key={c.kind} value={c.kind} disabled={!checkCanSetBlockKind(b, c.kind)}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field-label">
        {isRect ? "Color" : "Condition"}
        <CommitField value={b.label} label={isRect ? "Color" : "Condition"} placeholder={isRect ? "e.g. rgb(230, 240, 255)" : "e.g. every minute"} onCommit={props.onSetLabel} />
      </label>
      {b.branches.length > 0 && (
        <p className="hint">
          {b.branches.length} more branch{b.branches.length === 1 ? "" : "es"}: {b.branches.map((br) => `[${br.label}]`).join(", ")}. Edit them in the text.
        </p>
      )}
      <p className="hint">Removing the frame keeps the messages inside it.</p>
    </InspectorPanel>
  );
}
