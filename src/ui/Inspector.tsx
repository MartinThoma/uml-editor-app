/**
 * Side panel for the selected class, relation or note. Everything the canvas
 * can do by pointer is reachable here by keyboard. Fields commit on Enter or
 * when they lose focus; each commit is one undo step.
 */
import { useEffect, useId, useState, type ReactNode } from "react";
import { getRelationType, RELATION_TYPES, type RelationType } from "../uml/edits";
import { getClassKind, type ClassDef, type ClassKind, type Member, type Note, type Relation } from "../uml/model";
import { IconArrowSwap, IconClose, IconPlus, IconTrash } from "./icons";

interface CommitFieldProps {
  value: string;
  label: string;
  placeholder?: string;
  className?: string;
  list?: string;
  mono?: boolean;
  /** Return false to reject the value (the field resets). */
  onCommit: (value: string) => boolean | void;
}

/** A text input that reports its value on Enter or blur, and resets on Escape. */
export function CommitField({ value, label, placeholder, className, list, mono, onCommit }: CommitFieldProps) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = (): void => {
    if (draft === value) return;
    if (onCommit(draft) === false) setDraft(value);
  };
  return (
    <input
      className={`field${mono ? " mono" : ""}${className ? ` ${className}` : ""}`}
      value={draft}
      aria-label={label}
      placeholder={placeholder}
      list={list}
      spellCheck={false}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          setDraft(value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/** The side panel around one inspector: header with a close button, content and action buttons. */
export function InspectorPanel({ eyebrow, label, onClose, children, actions }: { eyebrow: string; label: string; onClose: () => void; children?: ReactNode; actions?: ReactNode }) {
  return (
    <aside className="inspector" aria-label={label}>
      <header className="inspector-head">
        <span className="eyebrow">{eyebrow}</span>
        <button type="button" className="icon-btn small" aria-label="Close panel" title="Close (Esc)" onClick={onClose}>
          <IconClose />
        </button>
      </header>
      {children}
      {actions && <footer className="inspector-actions">{actions}</footer>}
    </aside>
  );
}

/** A multi-line text field that commits when it loses focus. */
export function CommitTextArea({ value, label, onCommit }: { value: string; label: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <textarea
      className="field note-field"
      value={draft}
      aria-label={label}
      rows={4}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setDraft(value);
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
    />
  );
}

const KINDS: { kind: ClassKind; label: string }[] = [
  { kind: "class", label: "Class" },
  { kind: "abstract", label: "Abstract" },
  { kind: "interface", label: "Interface" },
  { kind: "enumeration", label: "Enum" },
];

export interface ClassInspectorProps {
  cls: ClassDef;
  allClasses: string[];
  relations: Relation[];
  getMemberSource: (member: Member) => string;
  onRename: (name: string) => boolean;
  onSetKind: (kind: ClassKind) => void;
  onUpdateMember: (member: Member, text: string) => void;
  onAddMember: (text: string) => void;
  onAddRelation: (to: string, type: RelationType) => void;
  onSelectRelation: (id: string) => void;
  onAddNote: () => void;
  onShowInText: () => void;
  onDelete: () => void;
  onClose: () => void;
}

function MemberList({ title, members, emptyHint, placeholder, getMemberSource, onUpdateMember, onAddMember }: {
  title: string;
  members: Member[];
  emptyHint: string;
  placeholder: string;
  getMemberSource: (member: Member) => string;
  onUpdateMember: (member: Member, text: string) => void;
  onAddMember: (text: string) => void;
}) {
  const [adding, setAdding] = useState("");
  return (
    <section className="inspector-section">
      <h3>{title}</h3>
      {members.length === 0 && <p className="hint">{emptyHint}</p>}
      <ul className="member-list">
        {members.map((m, i) => (
          <li key={`${i}:${getMemberSource(m)}`}>
            <CommitField value={getMemberSource(m)} label={`${title} ${i + 1}`} mono onCommit={(v) => onUpdateMember(m, v)} />
            <button type="button" className="icon-btn small" aria-label={`Delete ${getMemberSource(m)}`} title="Delete" onClick={() => onUpdateMember(m, "")}>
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
          onAddMember(adding);
          setAdding("");
        }}
      >
        <input className="field mono" value={adding} placeholder={placeholder} aria-label={`New ${title.toLowerCase().replace(/s$/, "")}`} spellCheck={false} onChange={(e) => setAdding(e.target.value)} />
        <button type="submit" className="icon-btn small" aria-label={`Add ${title.toLowerCase().replace(/s$/, "")}`} title="Add" disabled={!adding.trim()}>
          <IconPlus />
        </button>
      </form>
    </section>
  );
}

export function ClassInspector(props: ClassInspectorProps) {
  const { cls, relations } = props;
  const kind = getClassKind(cls.stereotype);
  const [target, setTarget] = useState("");
  const [type, setType] = useState<RelationType>("association");
  const targetsId = useId();
  const others = props.allClasses.filter((n) => n !== cls.name);
  const attributes = cls.members.filter((m) => m.kind === "attribute");
  const methods = cls.members.filter((m) => m.kind === "method");
  const related = relations.filter((r) => r.from === cls.name || r.to === cls.name);
  const isEnum = kind === "enumeration";

  return (
    <aside className="inspector" aria-label={`Class ${cls.name}`}>
      <header className="inspector-head">
        <span className="eyebrow">Class</span>
        <button type="button" className="icon-btn small" aria-label="Close panel" title="Close (Esc)" onClick={props.onClose}>
          <IconClose />
        </button>
      </header>
      <CommitField value={cls.name} label="Class name" className="name-field" onCommit={props.onRename} />
      <div className="segmented" role="radiogroup" aria-label="Kind">
        {KINDS.map((k) => (
          <button key={k.kind} type="button" role="radio" aria-checked={kind === k.kind} className={kind === k.kind ? "is-on" : ""} onClick={() => props.onSetKind(k.kind)}>
            {k.label}
          </button>
        ))}
      </div>
      {cls.stereotype && kind === "class" && <p className="hint">Stereotype «{cls.stereotype}» is kept as written.</p>}

      <MemberList
        title={isEnum ? "Values" : "Attributes"}
        members={attributes}
        emptyHint={isEnum ? "No values yet." : "No attributes yet."}
        placeholder={isEnum ? "VALUE" : "+Type name"}
        getMemberSource={props.getMemberSource}
        onUpdateMember={props.onUpdateMember}
        onAddMember={props.onAddMember}
      />
      {!isEnum && (
        <MemberList
          title="Methods"
          members={methods}
          emptyHint="No methods yet."
          placeholder="+name(Type arg) Return"
          getMemberSource={props.getMemberSource}
          onUpdateMember={props.onUpdateMember}
          onAddMember={(text) => props.onAddMember(text.includes("(") ? text : `${text}()`)}
        />
      )}
      <p className="hint">
        Visibility <code>+</code> public, <code>-</code> private, <code>#</code> protected, <code>~</code> package. End with <code>$</code> for static, <code>*</code> for abstract.
      </p>

      <section className="inspector-section">
        <h3>Relations</h3>
        {related.length === 0 && <p className="hint">Not connected. Drag the round handle on the class to another class, or add one here.</p>}
        <ul className="relation-list">
          {related.map((r) => {
            const info = RELATION_TYPES.find((t) => t.type === getRelationType(r))!;
            const other = r.from === cls.name ? r.to : r.from;
            return (
              <li key={r.id}>
                <button type="button" className="link-btn" onClick={() => props.onSelectRelation(r.id)}>
                  {info.label} {r.from === cls.name ? "→" : "←"} {other === cls.name ? "itself" : other}
                </button>
              </li>
            );
          })}
        </ul>
        <form
          className="relation-add"
          onSubmit={(e) => {
            e.preventDefault();
            const to = target.trim();
            if (!to) return;
            props.onAddRelation(to, type);
            setTarget("");
          }}
        >
          <select className="field" value={type} aria-label="Relation type" onChange={(e) => setType(e.target.value as RelationType)}>
            {RELATION_TYPES.map((t) => (
              <option key={t.type} value={t.type}>
                {t.label} ({t.hint})
              </option>
            ))}
          </select>
          <div className="row">
            <input className="field" list={targetsId} value={target} placeholder="Target class (new or existing)" aria-label="Target class" onChange={(e) => setTarget(e.target.value)} />
            <datalist id={targetsId}>
              {others.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
            <button type="submit" className="btn" disabled={!target.trim()}>
              Add
            </button>
          </div>
        </form>
      </section>

      <footer className="inspector-actions">
        <button type="button" className="btn" onClick={props.onAddNote}>
          Add note
        </button>
        <button type="button" className="btn" onClick={props.onShowInText}>
          Show in text
        </button>
        <button type="button" className="btn danger" onClick={props.onDelete}>
          <IconTrash /> Delete
        </button>
      </footer>
    </aside>
  );
}

const CARDINALITIES = ["1", "0..1", "*", "0..*", "1..*", "n"];

export interface RelationInspectorProps {
  relation: Relation;
  onSetType: (type: RelationType) => void;
  onUpdate: (patch: { fromCardinality?: string | null; toCardinality?: string | null; label?: string | null }) => void;
  onSwap: () => void;
  onSelectClass: (name: string) => void;
  onShowInText: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function RelationInspector({ relation, onSetType, onUpdate, onSwap, onSelectClass, onShowInText, onDelete, onClose }: RelationInspectorProps) {
  const listId = useId();
  const type = getRelationType(relation);
  const info = RELATION_TYPES.find((t) => t.type === type)!;
  const decoratedFrom = relation.fromEnd !== "none" && relation.toEnd === "none";
  const [plain, decorated] = decoratedFrom ? [relation.to, relation.from] : [relation.from, relation.to];
  return (
    <aside className="inspector" aria-label="Relation">
      <header className="inspector-head">
        <span className="eyebrow">Relation</span>
        <button type="button" className="icon-btn small" aria-label="Close panel" title="Close (Esc)" onClick={onClose}>
          <IconClose />
        </button>
      </header>
      <p className="relation-sentence">
        <button type="button" className="link-btn" onClick={() => onSelectClass(plain)}>
          {plain}
        </button>{" "}
        <span className="muted">{info.hint}</span>{" "}
        <button type="button" className="link-btn" onClick={() => onSelectClass(decorated)}>
          {decorated}
        </button>
      </p>
      <label className="field-label">
        Type
        <select className="field" value={type} aria-label="Relation type" onChange={(e) => onSetType(e.target.value as RelationType)}>
          {RELATION_TYPES.map((t) => (
            <option key={t.type} value={t.type}>
              {t.label} ({t.hint})
            </option>
          ))}
        </select>
      </label>
      <div className="two-col">
        <label className="field-label">
          At {relation.from}
          <CommitField value={relation.fromCardinality ?? ""} label={`Multiplicity at ${relation.from}`} placeholder="e.g. 1" list={listId} onCommit={(v) => onUpdate({ fromCardinality: v })} />
        </label>
        <label className="field-label">
          At {relation.to}
          <CommitField value={relation.toCardinality ?? ""} label={`Multiplicity at ${relation.to}`} placeholder="e.g. *" list={listId} onCommit={(v) => onUpdate({ toCardinality: v })} />
        </label>
      </div>
      <datalist id={listId}>
        {CARDINALITIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <label className="field-label">
        Label
        <CommitField value={relation.label ?? ""} label="Label" placeholder="e.g. places" onCommit={(v) => onUpdate({ label: v })} />
      </label>
      <footer className="inspector-actions">
        <button type="button" className="btn" onClick={onSwap} title="Put the decoration on the other end">
          <IconArrowSwap /> Reverse
        </button>
        <button type="button" className="btn" onClick={onShowInText}>
          Show in text
        </button>
        <button type="button" className="btn danger" onClick={onDelete}>
          <IconTrash /> Delete
        </button>
      </footer>
    </aside>
  );
}

export interface NoteInspectorProps {
  /** A class, sequence or state note: its text and what it is attached to. */
  note: Pick<Note, "text"> & { forClass?: string | null };
  onUpdate: (text: string) => void;
  onShowInText: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function NoteInspector({ note, onUpdate, onShowInText, onDelete, onClose }: NoteInspectorProps) {
  const [draft, setDraft] = useState(note.text);
  useEffect(() => setDraft(note.text), [note.text]);
  return (
    <aside className="inspector" aria-label="Note">
      <header className="inspector-head">
        <span className="eyebrow">Note{note.forClass ? ` for ${note.forClass}` : ""}</span>
        <button type="button" className="icon-btn small" aria-label="Close panel" title="Close (Esc)" onClick={onClose}>
          <IconClose />
        </button>
      </header>
      <textarea
        className="field note-field"
        value={draft}
        aria-label="Note text"
        rows={4}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== note.text && onUpdate(draft)}
      />
      <footer className="inspector-actions">
        <button type="button" className="btn" onClick={onShowInText}>
          Show in text
        </button>
        <button type="button" className="btn danger" onClick={onDelete}>
          <IconTrash /> Delete
        </button>
      </footer>
    </aside>
  );
}
