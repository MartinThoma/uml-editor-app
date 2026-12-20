import { describe, expect, it } from "vitest";
import { computeGanttLayout, findRow, ROW_HEIGHT } from "./layout";
import { parseGanttDiagram } from "./parser";

describe("Gantt layout", () => {
  it("draws one row per task and an empty row for a section without tasks", () => {
    const layout = computeGanttLayout(parseGanttDiagram("gantt\n  section A\n  a :2024-01-01, 2d\n  b :1d\n  section Empty\n  section C\n  c :1d\n"));
    expect(layout.rows.map((r) => [r.section, r.task])).toEqual([
      ["s0", "t0"],
      ["s0", "t1"],
      ["s1", null],
      ["s2", "t2"],
    ]);
    expect(findRow(layout, ROW_HEIGHT * 2 + 1)?.section).toBe("s1");
    expect(layout.sections.map((s) => s.tinted)).toEqual([true, false, true]);
  });

  it("does not repeat axis labels when the format shows only dates", () => {
    const layout = computeGanttLayout(parseGanttDiagram("gantt\n  t :2024-01-01, 3d\n"));
    const labels = layout.ticks.map((t) => t.label);
    expect(labels).toEqual(["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04"]);
  });

  it("uses times on the axis when the axis format shows them", () => {
    const layout = computeGanttLayout(parseGanttDiagram("gantt\n  dateFormat HH:mm\n  axisFormat %H:%M\n  a :17:00, 30m\n"));
    expect(layout.ticks.length).toBeGreaterThan(2);
    expect(layout.ticks[0].label).toBe("17:00");
  });

  it("places a milestone's diamond at its start plus half its duration", () => {
    const layout = computeGanttLayout(parseGanttDiagram("gantt\n  a :2024-01-01, 4d\n  m :milestone, 2024-01-01, 2d\n"));
    const [bar, milestone] = layout.tasks;
    const center = milestone.bar!.x + milestone.bar!.width / 2;
    expect(center).toBeCloseTo(bar.bar!.x + bar.bar!.width / 4);
  });
});
