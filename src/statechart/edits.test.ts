import { describe, expect, it } from "vitest";
import {
  addDescription,
  addEndPoint,
  addNote,
  addState,
  addTransition,
  deleteState,
  deleteTransition,
  renameState,
  reverseTransition,
  setStateKind,
  setStateLabel,
  updateDescription,
  updateNote,
  updateTransitionLabel,
} from "./edits";
import { findState, type StateDiagram } from "./model";
import { parseStateDiagram } from "./parser";

const BASE = `stateDiagram-v2
  %% Keep this comment
  [*] --> Idle
  Idle --> Busy : start
  state Busy {
    [*] --> Working
    Working --> [*]
  }
  Busy --> [*]
`;

function apply(text: string, edit: (text: string, diagram: StateDiagram) => string): string {
  const result = edit(text, parseStateDiagram(text));
  expect(parseStateDiagram(result).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return result;
}

describe("Write-back of state diagram edits", () => {
  it("adds a state at the top level or inside a composite", () => {
    expect(apply(BASE, (t, d) => addState(t, d, "Done", null))).toBe(BASE + "  Done\n");
    const inside = apply(BASE, (t, d) => addState(t, d, "Paused", "Busy"));
    expect(inside).toContain("    Working --> [*]\n    Paused\n  }\n");
    expect(findState(parseStateDiagram(inside), "Paused")!.parent).toBe("Busy");
  });

  it("opens a composite written on one line when a state is added to it", () => {
    const out = apply("stateDiagram-v2\n  state Busy {}\n", (t, d) => addState(t, d, "Inner", "Busy"));
    expect(out).toBe("stateDiagram-v2\n  state Busy {\n    Inner\n  }\n");
  });

  it("renames a state everywhere it is mentioned", () => {
    const out = apply(BASE, (t, d) => renameState(t, findState(d, "Busy")!, "Active"));
    expect(out).toContain("Idle --> Active : start");
    expect(out).toContain("state Active {");
    expect(out).toContain("Active --> [*]");
  });

  it("sets, changes and clears a display name", () => {
    const named = apply(BASE, (t, d) => setStateLabel(t, findState(d, "Idle")!, "Waiting for work"));
    expect(named).toContain('  state "Waiting for work" as Idle\n  [*] --> Idle\n');
    const changed = apply(named, (t, d) => setStateLabel(t, findState(d, "Idle")!, "Waiting"));
    expect(changed).toContain('state "Waiting" as Idle');
    expect(apply(changed, (t, d) => setStateLabel(t, findState(d, "Idle")!, ""))).toContain("  state Idle\n");
  });

  it("adds, changes and deletes description lines", () => {
    const added = apply(BASE, (t, d) => addDescription(t, d, findState(d, "Idle")!, "entry / reset"));
    expect(added).toContain("  Idle : entry / reset\n");
    const changed = apply(added, (t, d) => updateDescription(t, findState(d, "Idle")!.descriptions[0], "entry / clear"));
    expect(changed).toContain("Idle : entry / clear");
    expect(apply(changed, (t, d) => updateDescription(t, findState(d, "Idle")!.descriptions[0], ""))).not.toContain("entry");
  });

  it("makes a state a choice by declaring it at its first mention, and back", () => {
    const choice = apply(BASE, (t, d) => setStateKind(t, findState(d, "Idle")!, "choice"));
    expect(choice).toContain("  state Idle <<choice>>\n  [*] --> Idle\n");
    expect(findState(parseStateDiagram(choice), "Idle")!.kind).toBe("choice");
    const fork = apply(choice, (t, d) => setStateKind(t, findState(d, "Idle")!, "fork"));
    expect(fork).toContain("state Idle <<fork>>");
    expect(findState(parseStateDiagram(apply(fork, (t, d) => setStateKind(t, findState(d, "Idle")!, "state"))), "Idle")!.kind).toBe("state");
  });

  it("deletes a composite state with everything inside and its transitions", () => {
    const out = apply(BASE, (t, d) => deleteState(t, d, findState(d, "Busy")!));
    expect(out).toBe("stateDiagram-v2\n  %% Keep this comment\n  [*] --> Idle\n");
  });

  it("adds a transition in the scope that contains both states", () => {
    const top = apply(BASE, (t, d) => addTransition(t, d, "Busy", "Idle", "stop"));
    expect(top).toBe(BASE + "  Busy --> Idle : stop\n");
    const withState = apply(BASE, (t, d) => addState(t, d, "Paused", "Busy"));
    const inside = apply(withState, (t, d) => addTransition(t, d, "Working", "Paused"));
    expect(inside).toContain("    Working --> Paused\n  }\n");
  });

  it("marks a state as initial or final in its own scope", () => {
    const withState = apply(BASE, (t, d) => addState(t, d, "Paused", "Busy"));
    const out = apply(withState, (t, d) => addEndPoint(t, d, findState(d, "Paused")!, "end"));
    expect(out).toContain("    Paused --> [*]\n  }\n");
  });

  it("sets, changes and clears a transition label", () => {
    const labeled = apply(BASE, (t, d) => updateTransitionLabel(t, d.transitions.find((x) => x.from === "Busy" && x.to.endsWith("end"))!, "done"));
    expect(labeled).toContain("Busy --> [*] : done");
    const changed = apply(labeled, (t, d) => updateTransitionLabel(t, d.transitions[1], "go [ready]"));
    expect(changed).toContain("Idle --> Busy : go [ready]");
    expect(apply(changed, (t, d) => updateTransitionLabel(t, d.transitions[1], ""))).toContain("  Idle --> Busy\n");
  });

  it("reverses and deletes transitions", () => {
    expect(apply(BASE, (t, d) => reverseTransition(t, d.transitions[1]))).toContain("Busy --> Idle : start");
    expect(apply(BASE, (t, d) => deleteTransition(t, d.transitions[1]))).not.toContain("start");
  });

  it("writes a note on one line, or as a block when it has line breaks", () => {
    const one = apply(BASE, (t, d) => addNote(t, d, findState(d, "Idle")!, "right", "Waits here"));
    expect(one).toContain("  note right of Idle : Waits here\n");
    const block = apply(one, (t, d) => updateNote(t, d, d.notes[0], { side: "left", text: "Line one\nLine two" }));
    expect(block).toContain("  note left of Idle\n    Line one\n    Line two\n  end note\n");
    expect(parseStateDiagram(block).notes[0].text).toBe("Line one\nLine two");
    expect(apply(block, (t, d) => updateNote(t, d, d.notes[0], { text: " " }))).toBe(BASE);
  });
});
