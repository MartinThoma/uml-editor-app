import { describe, expect, it } from "vitest";
import {
  addMessage,
  addNote,
  addParticipant,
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
} from "./edits";
import { computeSequenceLayout, findInsertOffset } from "./layout";
import { findParticipant, type SequenceDiagram } from "./model";
import { parseSequenceDiagram } from "./parser";

const BASE = `sequenceDiagram
  %% Keep this comment
  participant A as Alice
  actor B
  A->>B: Hello
  loop Every minute
    B-->>A: Ping
  end
`;

function apply(text: string, edit: (text: string, diagram: SequenceDiagram) => string): string {
  const result = edit(text, parseSequenceDiagram(text));
  expect(parseSequenceDiagram(result).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return result;
}

describe("Write-back of sequence diagram edits", () => {
  it("adds a participant as the last declaration without touching other lines", () => {
    expect(apply(BASE, (t, d) => addParticipant(t, d, "C", "participant", 2))).toBe(BASE.replace("  actor B\n", "  actor B\n  participant C\n"));
  });

  it("adds a participant between others by declaring all of them in the new order", () => {
    const out = apply("sequenceDiagram\n  A->>B: Hi\n", (t, d) => addParticipant(t, d, "C", "participant", 1));
    expect(out).toBe("sequenceDiagram\n  participant A\n  participant C\n  participant B\n  A->>B: Hi\n");
  });

  it("moves a participant by reordering the declarations and keeps aliases and kinds", () => {
    const out = apply(BASE, (t, d) => moveParticipant(t, d, "B", 0));
    expect(out).toContain("  actor B\n  participant A as Alice\n");
    expect(parseSequenceDiagram(out).participants.map((p) => p.id)).toEqual(["B", "A"]);
  });

  it("renames a participant everywhere it is mentioned", () => {
    const out = apply(BASE, (t, d) => renameParticipant(t, findParticipant(d, "B")!, "Bob"));
    expect(out).toContain("actor Bob\n");
    expect(out).toContain("A->>Bob: Hello");
    expect(out).toContain("Bob-->>A: Ping");
  });

  it("sets, changes and clears a display name", () => {
    const named = apply(BASE, (t, d) => setParticipantLabel(t, d, findParticipant(d, "B")!, "Bob Builder"));
    expect(named).toContain("actor B as Bob Builder\n");
    const renamed = apply(named, (t, d) => setParticipantLabel(t, d, findParticipant(d, "A")!, "Alicia"));
    expect(renamed).toContain("participant A as Alicia\n");
    expect(apply(renamed, (t, d) => setParticipantLabel(t, d, findParticipant(d, "A")!, ""))).toContain("participant A\n");
  });

  it("switches between participant box and actor", () => {
    expect(apply(BASE, (t, d) => setParticipantKind(t, d, findParticipant(d, "A")!, "actor"))).toContain("actor A as Alice\n");
  });

  it("deletes a participant with every message that mentions it", () => {
    const out = apply(BASE, (t, d) => deleteParticipant(t, findParticipant(d, "B")!));
    expect(out).not.toMatch(/\bB\b/);
    expect(out).toContain("%% Keep this comment");
    expect(out).toContain("loop Every minute\n  end\n");
  });

  it("inserts a message where it is dropped, inside the block at that height", () => {
    const diagram = parseSequenceDiagram(BASE);
    const layout = computeSequenceLayout(diagram);
    const ping = layout.messages[1];
    // Dropped just below the ping, above `end`: the message goes into the loop.
    const at = findInsertOffset(layout, ping.rect.y + ping.rect.height + 4);
    const out = apply(BASE, (t, d) => addMessage(t, d, "A", "A", "think", at));
    expect(out).toContain("    B-->>A: Ping\n    A->>A: think\n  end\n");
  });

  it("appends a message at the end when dropped below everything", () => {
    const out = apply(BASE, (t, d) => addMessage(t, d, "B", "A", "Bye", null, "-)"));
    expect(out).toBe(BASE + "  B-)A: Bye\n");
  });

  it("changes a message's arrow, activation and text in one statement", () => {
    const out = apply(BASE, (t, d) => updateMessage(t, d.messages[0], { token: "-->>", activate: true, text: "Hi\nthere" }));
    expect(out).toContain("A-->>+B: Hi<br/>there\n");
    expect(parseSequenceDiagram(out).messages[0].text).toBe("Hi\nthere");
  });

  it("reverses a message", () => {
    expect(apply(BASE, (t, d) => reverseMessage(t, d.messages[0]))).toContain("B->>A: Hello");
  });

  it("moves a message within its block but not out of it", () => {
    const text = "sequenceDiagram\n  A->>B: one\n  A->>B: two\n  loop L\n    B->>A: three\n  end\n";
    const up = apply(text, (t, d) => moveStatement(t, d, d.messages[1].span, -1));
    expect(up).toBe("sequenceDiagram\n  A->>B: two\n  A->>B: one\n  loop L\n    B->>A: three\n  end\n");
    expect(apply(text, (t, d) => moveStatement(t, d, d.messages[2].span, -1))).toBe(text);
  });

  it("adds, edits and deletes a note", () => {
    const added = apply(BASE, (t, d) => addNote(t, d, ["A", "B"], "over", "Both", null));
    expect(added).toContain("  Note over A,B: Both\n");
    const moved = apply(added, (t, d) => updateNote(t, d.notes[0], { placement: "left of", text: "Only A" }));
    expect(moved).toContain("Note left of A: Only A");
    expect(apply(moved, (t, d) => updateNote(t, d.notes[0], { text: "" }))).toBe(BASE);
  });

  it("changes a frame's condition and kind, and removes the frame but not its content", () => {
    const relabeled = apply(BASE, (t, d) => updateBlockLabel(t, d.blocks[0], "Every hour"));
    expect(relabeled).toContain("loop Every hour\n");
    const optional = apply(relabeled, (t, d) => setBlockKind(t, d.blocks[0], "opt"));
    expect(optional).toContain("opt Every hour\n");
    const unwrapped = apply(optional, (t, d) => unwrapBlock(t, d.blocks[0]));
    expect(unwrapped).not.toContain("opt");
    expect(unwrapped).not.toMatch(/^\s*end$/m);
    expect(unwrapped).toContain("B-->>A: Ping");
  });

  it("puts a frame around a message", () => {
    const out = apply(BASE, (t, d) => wrapInBlock(t, d.messages[0].span, "opt", "if logged in"));
    expect(out).toContain("  opt if logged in\n    A->>B: Hello\n  end\n");
    expect(parseSequenceDiagram(out).messages[0].parent).toBe("b0");
  });

  it("turns numbering on and off", () => {
    const on = apply(BASE, (t, d) => toggleAutonumber(t, d));
    expect(on.startsWith("sequenceDiagram\n  autonumber\n")).toBe(true);
    expect(apply(on, (t, d) => toggleAutonumber(t, d))).toBe(BASE);
  });
});
