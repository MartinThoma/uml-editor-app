import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEntry, describeDiagram, openLibrary, removeEntry, updateIndex, upsertEntry } from "./library";
import { INDEX_KEY, LEGACY_DOC_KEY, getDiagramKey, loadDiagram, loadIndex, saveDiagram, saveIndex, type DiagramIndex } from "./storage";

const SAMPLE = "classDiagram\n  class Sample\n";

function storeDiagram(id: string, text: string, updatedAt: number): void {
  saveDiagram(id, { text, positions: {} });
  const index = loadIndex() ?? { activeId: null, entries: [] };
  saveIndex(upsertEntry(index, { ...createEntry(id, text, undefined), updatedAt }));
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("describeDiagram", () => {
  it.each([
    { id: "class-first-class", text: "classDiagram\n  class Order\n  class Item\n", kind: "class", name: "Order" },
    { id: "class-empty", text: "classDiagram\n", kind: "class", name: "Untitled" },
    { id: "sequence-title", text: "sequenceDiagram\n  title Checkout\n  A->>B: hi\n", kind: "sequence", name: "Checkout" },
    { id: "sequence-participants", text: "sequenceDiagram\n  participant A as Alice\n  A->>Bob: hi\n", kind: "sequence", name: "Alice, Bob" },
    { id: "state-initial-state-label", text: 'stateDiagram-v2\n  state "Waiting room" as W\n  Other --> W\n  [*] --> W\n', kind: "state", name: "Waiting room" },
    { id: "state-without-start", text: "stateDiagram-v2\n  Idle --> Busy\n", kind: "state", name: "Idle" },
    { id: "state-empty", text: "stateDiagram-v2\n", kind: "state", name: "Untitled" },
    { id: "gantt-title", text: "gantt\n  title Relaunch\n  Design :2024-01-01, 3d\n", kind: "gantt", name: "Relaunch" },
    { id: "gantt-first-task", text: "gantt\n  section Plan\n  Design :2024-01-01, 3d\n", kind: "gantt", name: "Design" },
    { id: "gantt-empty", text: "gantt\n", kind: "gantt", name: "Untitled" },
  ])("$id: names a diagram after its content", ({ text, kind, name }) => {
    expect(describeDiagram(text)).toEqual({ kind, name });
  });
});

describe("createEntry", () => {
  it("keeps a name the user chose when the content changes", () => {
    const previous = { id: "a", name: "Mine", renamed: true, kind: "class" as const, updatedAt: 1 };
    expect(createEntry("a", "sequenceDiagram\n  title Other\n", previous, 5)).toEqual({ id: "a", name: "Mine", renamed: true, kind: "sequence", updatedAt: 5 });
  });
});

describe("openLibrary", () => {
  it("starts with the sample as the only saved diagram", () => {
    const opened = openLibrary(SAMPLE);
    expect(opened.doc.text).toBe(SAMPLE);
    expect(opened.index.entries.map((e) => e.name)).toEqual(["Sample"]);
    expect(loadIndex()).toEqual(opened.index);
    expect(loadDiagram(opened.id)?.text).toBe(SAMPLE);
  });

  it("moves the single diagram of older versions into the list and removes the old key", () => {
    localStorage.setItem(LEGACY_DOC_KEY, JSON.stringify({ text: "classDiagram\n  class Old\n", positions: { Old: { x: 1, y: 2 } } }));
    const opened = openLibrary(SAMPLE);
    expect(opened.doc).toEqual({ text: "classDiagram\n  class Old\n", positions: { Old: { x: 1, y: 2 } } });
    expect(loadDiagram(opened.id)).toEqual(opened.doc);
    expect(loadIndex()?.entries.map((e) => e.name)).toEqual(["Old"]);
    expect(localStorage.getItem(LEGACY_DOC_KEY)).toBeNull();
  });

  it("keeps the diagram of older versions when the new keys cannot be written", () => {
    const legacy = JSON.stringify({ text: "classDiagram\n  class Old\n", positions: {} });
    localStorage.setItem(LEGACY_DOC_KEY, legacy);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    const opened = openLibrary(SAMPLE);
    expect(opened.doc.text).toBe("classDiagram\n  class Old\n");
    expect(localStorage.getItem(LEGACY_DOC_KEY)).toBe(legacy);
  });

  it("opens the diagram that was open last", () => {
    storeDiagram("a", "classDiagram\n  class A\n", 1);
    storeDiagram("b", "classDiagram\n  class B\n", 2);
    saveIndex({ ...loadIndex()!, activeId: "a" });
    expect(openLibrary(SAMPLE).id).toBe("a");
  });

  it("opens the newest diagram when the last open one is gone", () => {
    storeDiagram("a", "classDiagram\n  class A\n", 1);
    storeDiagram("b", "classDiagram\n  class B\n", 2);
    saveIndex({ ...loadIndex()!, activeId: "gone" });
    const opened = openLibrary(SAMPLE);
    expect(opened.id).toBe("b");
    expect(loadIndex()?.activeId).toBe("b");
  });

  it("lists stored diagrams that a broken index lost, and drops entries without a diagram", () => {
    storeDiagram("a", "classDiagram\n  class A\n", 1);
    saveDiagram("orphan", { text: "sequenceDiagram\n  title Lost\n", positions: {} });
    saveIndex(upsertEntry(loadIndex()!, { id: "missing", name: "Missing", renamed: false, kind: "class", updatedAt: 9 }));
    const opened = openLibrary(SAMPLE);
    expect(opened.index.entries.map((e) => e.name).sort()).toEqual(["A", "Lost"]);
  });

  it("recovers the diagrams when the index is not valid JSON", () => {
    saveDiagram("a", { text: "classDiagram\n  class A\n", positions: {} });
    localStorage.setItem(INDEX_KEY, "{not json");
    const opened = openLibrary(SAMPLE);
    expect(opened.id).toBe("a");
    expect(opened.doc.text).toBe("classDiagram\n  class A\n");
  });
});

describe("updateIndex", () => {
  it("keeps diagrams another tab added since this tab read the index", () => {
    const mine: DiagramIndex = { activeId: "a", entries: [{ id: "a", name: "A", renamed: false, kind: "class", updatedAt: 1 }] };
    saveIndex(upsertEntry(mine, { id: "other", name: "Other", renamed: false, kind: "class", updatedAt: 2 }));
    const next = updateIndex(mine, (i) => upsertEntry(i, { id: "b", name: "B", renamed: false, kind: "class", updatedAt: 3 }));
    expect(next.entries.map((e) => e.id)).toEqual(["a", "other", "b"]);
    expect(loadIndex()).toEqual(next);
  });

  it("keeps the type of every diagram across a reload, Gantt charts included", () => {
    const kinds = ["class", "sequence", "state", "gantt"] as const;
    saveIndex({ activeId: null, entries: kinds.map((kind, i) => ({ id: kind, name: kind, renamed: false, kind, updatedAt: i })) });
    expect(loadIndex()!.entries.map((e) => e.kind)).toEqual(kinds);
  });

  it("works in memory when the storage cannot be read", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    const mine: DiagramIndex = { activeId: "a", entries: [{ id: "a", name: "A", renamed: false, kind: "class", updatedAt: 1 }] };
    expect(updateIndex(mine, (i) => removeEntry(i, "a"))).toEqual({ activeId: null, entries: [] });
  });
});

it("stores each diagram under its own key", () => {
  saveDiagram("x", { text: "classDiagram\n", positions: {} });
  expect(localStorage.getItem(getDiagramKey("x"))).toContain("classDiagram");
});
