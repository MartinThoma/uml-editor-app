import { Fragment, useEffect, useRef, useState } from "react";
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

const GESTURES: [string, string][] = [
  ["Double-click empty space", "Add a class there"],
  ["Double-click a class name, member or note", "Edit it in place"],
  ["Double-click below a class's members", "Add an attribute or method"],
  ["Drag the round handle of a selected class", "Connect it to another class, or drop on empty space for a new connected class"],
  ["Drag empty space, or scroll", "Move the view"],
  ["Ctrl/⌘ + scroll, or pinch", "Zoom"],
];

const SYNTAX: [string, string][] = [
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
];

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
  version: string;
  onClose: () => void;
  onCheckForUpdates: () => Promise<UpdateCheckResult>;
}

/** The “?” dialog: shortcuts, gestures, syntax, version and the repository. */
export function HelpDialog({ open, version, onClose, onCheckForUpdates }: HelpDialogProps) {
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
            <strong>UML Editor</strong> draws class diagrams from <a href="https://mermaid.js.org/syntax/classDiagram.html" target="_blank" rel="noopener noreferrer">Mermaid class diagram</a> text.
            Everything runs in your browser and works offline; your diagram is saved on this device and never uploaded.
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
              {GESTURES.map(([gesture, effect]) => (
                <tr key={gesture}>
                  <td className="keys">{gesture}</td>
                  <td>{effect}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section aria-labelledby="help-syntax">
          <h3 id="help-syntax">Text syntax</h3>
          <table className="syntax">
            <tbody>
              {SYNTAX.map(([code, meaning]) => (
                <tr key={code}>
                  <td>
                    <pre>{code}</pre>
                  </td>
                  <td>{meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">
            Members: <code>+</code> public, <code>-</code> private, <code>#</code> protected, <code>~</code> package; a trailing <code>$</code> makes a member static,{" "}
            <code>*</code> abstract. Lines starting with <code>%%</code> are comments.
          </p>
        </section>
      </div>
    </dialog>
  );
}
