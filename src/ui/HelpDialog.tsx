import { Fragment, useEffect, useRef, useState } from "react";
import type { DiagramKind } from "../common/source";
import type { UpdateCheckResult } from "../pwa/autoUpdate";
import { IconClose, IconExternal } from "./icons";
import { formatKey, SHORTCUTS, type Shortcut } from "./shortcuts";

export const REPOSITORY_URL = "https://github.com/MartinThoma/uml-editor-app";

/** Turn a build version like `20261214T131706Z-abc1234` into a readable date. */
export function formatBuildDate(version: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/.exec(version);
  if (!match) return null;
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5]));
  return date.toLocaleString("en", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

const CHECK_MESSAGES: Record<UpdateCheckResult, string> = {
  update: "A newer version is downloading. An “Update” button appears at the top when it is ready.",
  current: "You have the latest version.",
  offline: "You are offline. Try again when you are connected.",
  unavailable: "Update checks are not available here (development build, or the browser has no service worker).",
  error: "Could not reach the server to check for updates.",
};

const COMMON_GESTURES: [string, string][] = [
  ["Drag empty space, or scroll", "Move the view"],
  ["Ctrl/⌘ + scroll, or pinch", "Zoom"],
];

const GESTURES: Record<DiagramKind, [string, string][]> = {
  class: [
    ["Double-click empty space", "Add a class there"],
    ["Double-click a class name, member or note", "Edit it in place"],
    ["Double-click below a class's members", "Add an attribute or method"],
    ["Drag the round handle of a selected class", "Connect it to another class, or drop on empty space for a new connected class"],
  ],
  sequence: [
    ["Double-click empty space", "Add a participant there"],
    ["Double-click a name, message, note or frame condition", "Edit it in place"],
    ["Drag a participant sideways", "Change the order of the lifelines"],
    ["Drag the round handle below a selected participant", "Send a message to the lifeline where you release it, at that height; to its own lifeline for a self message; to empty space for a new participant"],
  ],
  state: [
    ["Double-click empty space", "Add a state there (inside a composite state if you are in its frame)"],
    ["Double-click a state name, description, transition or note", "Edit it in place"],
    ["Drag a composite state's frame", "Move it with everything inside"],
    ["Drag the round handle of a selected state", "Add a transition to another state, or drop on empty space for a new connected state"],
  ],
  gantt: [
    ["Double-click empty space", "Add a task there: in that row's section, starting on that date"],
    ["Double-click a task or section name", "Edit it in place"],
    ["Drag a bar sideways", "Change its start date"],
    ["Drag the right end of a bar", "Change its end or duration"],
    ["Drag the round handle of a selected task", "Let the task you drop it on start after this one, or drop on empty space for a new task after it"],
  ],
};

const SYNTAX: Record<DiagramKind, [string, string][]> = {
  class: [
    ["class Order {\n  +int id\n  +total() float\n}", "A class with an attribute and a method"],
    ["<<interface>> Payable", "Interface (also abstract, enumeration)"],
    ["Animal <|-- Duck", "Inheritance: Duck extends Animal"],
    ["Duck ..|> Swimmer", "Realization: Duck implements Swimmer"],
    ["Car *-- Wheel", "Composition (Car owns Wheel)"],
    ["Team o-- Player", "Aggregation"],
    ["Order --> Customer", "Association"],
    ["Order ..> Logger", "Dependency"],
    ['Customer "1" --> "*" Order : places', "Multiplicities and a label"],
    ['note for Order "Text"', "A note attached to a class"],
  ],
  sequence: [
    ["participant A as Alice\nactor U as User", "Participants in this order, with display names"],
    ["Alice->>Bob: Hello", "Synchronous message (solid, arrowhead)"],
    ["Bob-->>Alice: Hi", "Reply (dotted)"],
    ["Alice-)Bob: Event", "Asynchronous message (open arrow); -x for a lost message"],
    ["Alice->>+Bob: Call\nBob-->>-Alice: Done", "Activate Bob with the call, deactivate with the reply"],
    ["Note right of Bob: Text\nNote over Alice,Bob: Text", "Notes"],
    ["loop Every minute\n  Alice->>Bob: Ping\nend", "Loop frame (also opt, break, critical)"],
    ["alt Paid\n  A->>B: Ship\nelse Not paid\n  A->>B: Remind\nend", "Alternatives (par … and … end for parallel)"],
    ["autonumber", "Number the messages"],
  ],
  state: [
    ["[*] --> Idle", "Initial state"],
    ["Idle --> Busy : start", "Transition with a label (event [guard] / action)"],
    ["Busy --> [*]", "Final state"],
    ['state "Waiting for payment" as Waiting', "A display name for an id"],
    ["Busy : entry / start timer", "A description line in the state"],
    ["state Check <<choice>>", "Choice (also <<fork>>, <<join>>)"],
    ["state Active {\n  [*] --> Running\n}", "Composite state with its own initial state"],
    ["note right of Busy : Text", "A note next to a state"],
  ],
  gantt: [
    ["dateFormat YYYY-MM-DD", "How dates are written (also HH:mm, DD.MM.YYYY, …)"],
    ["section Design", "A section: the tasks below belong to it"],
    ["Research :res, 2024-01-01, 5d", "Task with an id, a start date and a duration (h, d, w, M, y)"],
    ["Sketches :after res, 3d", "Starts when the task with the id res ends"],
    ["Review :2d", "Starts when the task above ends"],
    ["Build :2024-01-08, 2024-01-20", "Start and end date"],
    ["Fix :crit, active, 3d", "Tags first: done, active, crit, milestone"],
    ["Release :milestone, 2024-02-01, 0d", "A milestone"],
    ["excludes weekends", "Durations skip weekends (also dates and weekdays)"],
    ["axisFormat %d %b", "Axis labels (d3 format codes)"],
  ],
};

const ABOUT: Record<DiagramKind, { name: string; url: string }> = {
  class: { name: "Mermaid class diagram", url: "https://mermaid.js.org/syntax/classDiagram.html" },
  sequence: { name: "Mermaid sequence diagram", url: "https://mermaid.js.org/syntax/sequenceDiagram.html" },
  state: { name: "Mermaid state diagram", url: "https://mermaid.js.org/syntax/stateDiagram.html" },
  gantt: { name: "Mermaid Gantt chart", url: "https://mermaid.js.org/syntax/gantt.html" },
};

function Keys({ shortcut }: { shortcut: Shortcut }) {
  return (
    <>
      {shortcut.combos.map((combo, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="muted"> or </span>}
          <span className="combo">
            {combo.map((key) => (
              <kbd key={key}>{formatKey(key)}</kbd>
            ))}
          </span>
        </Fragment>
      ))}
    </>
  );
}

interface HelpDialogProps {
  open: boolean;
  /** The current diagram type: gestures and syntax are shown for it. */
  kind: DiagramKind;
  version: string;
  onClose: () => void;
  onCheckForUpdates: () => Promise<UpdateCheckResult>;
}

/** The “?” dialog: shortcuts, gestures, syntax, version and the repository. */
export function HelpDialog({ open, kind, version, onClose, onCheckForUpdates }: HelpDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<UpdateCheckResult | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  const built = formatBuildDate(version);

  return (
    <dialog
      ref={dialogRef}
      className="help-dialog"
      aria-labelledby="help-title"
      onClose={onClose}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself) closes it.
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="help-body">
        <header className="help-head">
          <h2 id="help-title">Help</h2>
          <button type="button" className="icon-btn" aria-label="Close help" onClick={onClose}>
            <IconClose />
          </button>
        </header>

        <section className="help-about" aria-label="About">
          <p>
            <strong>UML Editor</strong> draws class, sequence and state diagrams and Gantt charts from Mermaid text. The first line picks the type:{" "}
            <code>classDiagram</code>, <code>sequenceDiagram</code>, <code>stateDiagram-v2</code> or <code>gantt</code>. Everything runs in your browser and works offline; your diagrams are saved on this device
            (switch between them under Diagrams) and never uploaded.
          </p>
          <dl className="facts">
            <dt>Version</dt>
            <dd>
              <code data-testid="app-version">{version}</code>
            </dd>
            {built && (
              <>
                <dt>Built</dt>
                <dd>{built}</dd>
              </>
            )}
          </dl>
          <div className="help-actions">
            <a className="btn" href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer">
              Source on GitHub <IconExternal />
            </a>
            <a className="btn" href={`${REPOSITORY_URL}/issues/new`} target="_blank" rel="noopener noreferrer">
              Report a bug or idea <IconExternal />
            </a>
            <button
              type="button"
              className="btn"
              disabled={checking}
              onClick={async () => {
                setChecking(true);
                setCheckResult(await onCheckForUpdates());
                setChecking(false);
              }}
            >
              {checking ? "Checking…" : "Check for updates"}
            </button>
          </div>
          {checkResult && (
            <p className="hint" role="status">
              {CHECK_MESSAGES[checkResult]}
            </p>
          )}
          <p className="hint">Contributions are welcome: open an issue or a pull request on GitHub.</p>
        </section>

        <section aria-labelledby="help-keys">
          <h3 id="help-keys">Keyboard shortcuts</h3>
          <div className="shortcut-groups">
            {groups.map((group) => (
              <table key={group} className="shortcuts">
                <caption>{group}</caption>
                <tbody>
                  {SHORTCUTS.filter((s) => s.group === group).map((s) => (
                    <tr key={s.id}>
                      <td className="keys">
                        <Keys shortcut={s} />
                      </td>
                      <td>{s.label}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>
          <p className="hint">Single-key shortcuts work when the cursor is not in the text.</p>
        </section>

        <section aria-labelledby="help-mouse">
          <h3 id="help-mouse">Mouse and touch</h3>
          <table className="shortcuts">
            <tbody>
              {[...GESTURES[kind], ...COMMON_GESTURES].map(([gesture, effect]) => (
                <tr key={gesture}>
                  <td className="keys">{gesture}</td>
                  <td>{effect}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section aria-labelledby="help-syntax">
          <h3 id="help-syntax">
            Text syntax:{" "}
            <a href={ABOUT[kind].url} target="_blank" rel="noopener noreferrer">
              {ABOUT[kind].name}
            </a>
          </h3>
          <table className="syntax">
            <tbody>
              {SYNTAX[kind].map(([code, meaning]) => (
                <tr key={code}>
                  <td>
                    <pre>{code}</pre>
                  </td>
                  <td>{meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {kind === "class" && (
            <p className="hint">
              Members: <code>+</code> public, <code>-</code> private, <code>#</code> protected, <code>~</code> package; a trailing <code>$</code> makes a member static,{" "}
              <code>*</code> abstract. Lines starting with <code>%%</code> are comments.
            </p>
          )}
          {kind === "sequence" && (
            <p className="hint">
              Participants appear in the order they are declared or first mentioned. <code>{"<br>"}</code> breaks a line. Boxes, links, <code>create</code> and{" "}
              <code>destroy</code> are kept in the text but not drawn. Lines starting with <code>%%</code> are comments.
            </p>
          )}
          {kind === "state" && (
            <p className="hint">
              <code>--</code> separates concurrent regions; they are drawn in one frame. Styles (<code>classDef</code>, <code>class</code>, <code>style</code>, <code>:::</code>) are kept
              in the text but not drawn. Lines starting with <code>%%</code> are comments.
            </p>
          )}
        </section>
      </div>
    </dialog>
  );
}
