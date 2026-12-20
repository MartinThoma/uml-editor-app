import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocument, type DocumentApi, type DocumentOptions } from "./document";
import { loadDiagram, loadIndex } from "./storage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let api: DocumentApi;

/** Render `useDocument` and keep its latest return value in `api`. */
function renderDocument(options: DocumentOptions = {}): void {
  function Probe() {
    api = useDocument(options);
    return null;
  }
  root = createRoot(document.createElement("div"));
  act(() => root!.render(createElement(Probe)));
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useDocument with several diagrams", () => {
  it("keeps each diagram's text when switching before the autosave runs", () => {
    renderDocument();
    const first = api.id;
    act(() => api.setTextFromEditor("classDiagram\n  class First\n"));
    act(() => api.create("classDiagram\n"));
    const second = api.id;
    act(() => api.setTextFromEditor("classDiagram\n  class Second\n"));
    act(() => void api.switchTo(first));
    act(() => vi.advanceTimersByTime(1000));

    expect(api.text).toBe("classDiagram\n  class First\n");
    expect(loadDiagram(first)?.text).toBe("classDiagram\n  class First\n");
    expect(loadDiagram(second)?.text).toBe("classDiagram\n  class Second\n");
    expect(loadIndex()?.activeId).toBe(first);
  });

  it("keeps the undo history of a diagram while the page is open", () => {
    renderDocument();
    const first = api.id;
    const original = api.text;
    act(() => api.commit("classDiagram\n  class Changed\n"));
    act(() => api.create("classDiagram\n"));
    expect(api.canUndo).toBe(false);
    act(() => void api.switchTo(first));
    expect(api.canUndo).toBe(true);
    act(() => api.undo());
    expect(api.text).toBe(original);
  });

  it("lists diagrams newest first, with names from the content until one is chosen", () => {
    vi.setSystemTime(1000);
    renderDocument();
    vi.setSystemTime(2000);
    act(() => api.create("sequenceDiagram\n  title Checkout\n"));
    expect(api.entries.map((e) => e.name)).toEqual(["Checkout", "Shape"]);
    act(() => api.rename(api.id, "  Payment  "));
    vi.setSystemTime(3000);
    act(() => api.commit("sequenceDiagram\n  title Other\n"));
    act(() => vi.advanceTimersByTime(1000));
    expect(api.entries[0]).toMatchObject({ name: "Payment", renamed: true, kind: "sequence" });
    act(() => api.rename(api.id, ""));
    expect(api.entries[0]).toMatchObject({ name: "Other", renamed: false });
  });

  it("opens the newest other diagram when the open one is deleted, and never a deleted one", () => {
    vi.setSystemTime(1000);
    renderDocument();
    const first = api.id;
    vi.setSystemTime(2000);
    act(() => api.create("classDiagram\n  class Second\n"));
    const second = api.id;
    act(() => api.commit("classDiagram\n  class Edited\n"));
    act(() => api.remove(second));
    act(() => vi.advanceTimersByTime(1000));
    expect(api.id).toBe(first);
    expect(loadDiagram(second)).toBeNull();
    expect(loadIndex()?.entries.map((e) => e.id)).toEqual([first]);
  });

  it("leaves one empty diagram when the last one is deleted", () => {
    renderDocument({ emptyText: "classDiagram\n" });
    const only = api.id;
    act(() => api.commit("classDiagram\n  class Unsaved\n"));
    act(() => api.remove(only));
    act(() => vi.advanceTimersByTime(1000));
    expect(api.text).toBe("classDiagram\n");
    expect(api.entries).toHaveLength(1);
    expect(loadDiagram(only)).toBeNull();
    expect(loadIndex()?.entries.map((e) => e.id)).toEqual([api.id]);
  });

  it("reports a failed save once", () => {
    const onSaveFailed = vi.fn();
    renderDocument({ onSaveFailed });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    act(() => api.commit("classDiagram\n  class A\n"));
    act(() => vi.advanceTimersByTime(1000));
    act(() => api.commit("classDiagram\n  class B\n"));
    act(() => vi.advanceTimersByTime(1000));
    expect(onSaveFailed).toHaveBeenCalledTimes(1);
    expect(api.text).toBe("classDiagram\n  class B\n");
  });

  it("keeps edits that could not be saved when switching away and back", () => {
    renderDocument();
    const first = api.id;
    act(() => api.create("classDiagram\n  class Second\n"));
    const second = api.id;
    act(() => void api.switchTo(first));
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    act(() => api.commit("classDiagram\n  class Unsaved\n"));
    act(() => void api.switchTo(second));
    act(() => void api.switchTo(first));
    expect(api.text).toBe("classDiagram\n  class Unsaved\n");
    // Once the storage works again, the next save writes it.
    setItem.mockRestore();
    act(() => api.flush());
    expect(loadDiagram(first)?.text).toBe("classDiagram\n  class Unsaved\n");
  });
});
