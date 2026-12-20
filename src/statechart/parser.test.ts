import { describe, expect, it } from "vitest";
import { getStateTitle } from "./model";
import { STATE_SAMPLE } from "../common/samples";
import { parseStateDiagram } from "./parser";

/** Examples from the Mermaid documentation (mermaid.js.org/syntax/stateDiagram.html). */
const DOCS_EXAMPLES: [string, string][] = [
  [
    "docs-front-matter-and-transitions",
    `---
title: Simple sample
---
stateDiagram
    [*] --> Still
    Still --> [*]

    Still --> Moving
    Moving --> Still
    Moving --> Crash
    Crash --> [*]`,
  ],
  [
    "docs-composites",
    `stateDiagram
    [*] --> First
    state First {
        [*] --> second
        second --> [*]
    }

    [*] --> NamedComposite
    NamedComposite: Another Composite
    state NamedComposite {
        [*] --> namedSimple
        namedSimple --> [*]
        namedSimple: Another simple
    }`,
  ],
  [
    "docs-choice",
    `stateDiagram
    state if_state <<choice>>
    [*] --> IsPositive
    IsPositive --> if_state
    if_state --> False: if n < 0
    if_state --> True : if n >= 0`,
  ],
  [
    "docs-fork-join",
    `stateDiagram
    state fork_state <<fork>>
      [*] --> fork_state
      fork_state --> State2
      fork_state --> State3

      state join_state <<join>>
      State2 --> join_state
      State3 --> join_state
      join_state --> State4
      State4 --> [*]`,
  ],
  [
    "docs-notes",
    `stateDiagram
    State1: The state with a note
    note right of State1
        Important information! You can write
        notes.
    end note
    State1 --> State2
    note left of State2 : This is the note to the left.`,
  ],
  [
    "docs-concurrency",
    `stateDiagram
    [*] --> Active

    state Active {
        [*] --> NumLockOff
        NumLockOff --> NumLockOn : EvNumLockPressed
        NumLockOn --> NumLockOff : EvNumLockPressed
        --
        [*] --> CapsLockOff
        CapsLockOff --> CapsLockOn : EvCapsLockPressed
        CapsLockOn --> CapsLockOff : EvCapsLockPressed
    }`,
  ],
];

describe("parseStateDiagram", () => {
  it.each(DOCS_EXAMPLES)("%s parses without errors", (_id, source) => {
    const diagram = parseStateDiagram(source);
    expect(diagram.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(diagram.transitions.length).toBeGreaterThan(0);
  });

  it("scopes [*] to the composite state it is written in", () => {
    const d = parseStateDiagram(DOCS_EXAMPLES[1][1]);
    const keys = d.states.map((s) => s.key);
    expect(keys).toContain("[*]start");
    expect(keys).toContain("First/[*]start");
    expect(keys).toContain("First/[*]end");
    expect(d.states.find((s) => s.key === "second")!.parent).toBe("First");
    expect(d.states.find((s) => s.key === "First")!.composite).not.toBeNull();
  });

  it("gives each concurrent region its own start point", () => {
    const d = parseStateDiagram(DOCS_EXAMPLES[5][1]);
    expect(d.states.filter((s) => s.kind === "start").map((s) => s.key)).toEqual(["[*]start", "Active/[*]start", "Active/1/[*]start"]);
    expect(d.diagnostics.some((x) => x.severity === "warning")).toBe(true);
  });

  it("reads pseudo-states, labels, descriptions and multi-line notes", () => {
    const source = 'stateDiagram-v2\n  state "Waiting for input" as Idle\n  Busy : working\n  state check <<choice>>\n  note right of Busy\n    line one\n    line two\n  end note\n';
    const d = parseStateDiagram(source);
    const idle = d.states.find((s) => s.key === "Idle")!;
    expect(getStateTitle(idle)).toBe("Waiting for input");
    expect(getStateTitle(d.states.find((s) => s.key === "Busy")!)).toBe("working");
    expect(d.states.find((s) => s.key === "check")!.kind).toBe("choice");
    expect(d.notes[0]).toMatchObject({ target: "Busy", side: "right", text: "line one\nline two" });
    expect(source.slice(d.notes[0].span.from, d.notes[0].span.to)).toMatch(/^note right of Busy[\s\S]*end note$/);
  });

  it("records transition labels with their spans", () => {
    const source = "stateDiagram-v2\n  A --> B : go %% comment\n";
    const d = parseStateDiagram(source);
    const t = d.transitions[0];
    expect(t.label).toBe("go");
    expect(source.slice(t.labelSpan!.from, t.labelSpan!.to)).toBe("go");
  });

  it.each([
    ["error-unclosed-composite", "stateDiagram-v2\n  state A {\n    B --> C\n", "error"],
    ["error-stray-brace", "stateDiagram-v2\n  }\n", "error"],
    ["error-unreadable-line", "stateDiagram-v2\n  A -> B\n", "error"],
    ["warning-styles-not-drawn", "stateDiagram-v2\n  classDef hot fill:#f00\n  A --> B\n", "warning"],
    ["warning-missing-header", "A --> B\n", "warning"],
  ])("%s is reported", (_id, source, severity) => {
    expect(parseStateDiagram(source).diagnostics.some((x) => x.severity === severity)).toBe(true);
  });
});

describe("Example for new state diagrams", () => {
  it("parses without errors or warnings and uses labels, a choice, a composite state, descriptions and a note", () => {
    const diagram = parseStateDiagram(STATE_SAMPLE);
    expect(diagram.diagnostics).toEqual([]);
    const byName = new Map(diagram.states.map((s) => [s.key, s]));
    expect(byName.get("Review")!.label).toBe("In review");
    expect(byName.get("Decision")!.kind).toBe("choice");
    expect(byName.get("Live")!.parent).toBe("Published");
    expect(byName.get("Archived")!.descriptions).toHaveLength(2);
    expect(diagram.notes).toHaveLength(1);
  });
});
