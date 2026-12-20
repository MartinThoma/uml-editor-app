import { describe, expect, it } from "vitest";
import { GANTT_SAMPLE } from "../common/samples";
import { detectDiagramKind } from "../common/source";
import { parseGanttDiagram } from "./parser";

/** Examples from the Mermaid documentation (mermaid.js.org/syntax/gantt.html). */
const DOCS_EXAMPLES: [string, string][] = [
  [
    "docs-basic",
    `gantt
    title A Gantt Diagram
    dateFormat YYYY-MM-DD
    section Section
        A task          :a1, 2014-01-01, 30d
        Another task    :after a1, 20d
    section Another
        Task in Another :2014-01-12, 12d
        another task    :24d`,
  ],
  [
    "docs-milestones",
    `gantt
    dateFormat HH:mm
    axisFormat %H:%M
    Initial milestone : milestone, m1, 17:49, 2m
    Task A : 10m
    Task B : 5m
    Final milestone : milestone, m2, 18:08, 4m`,
  ],
  [
    "docs-weekend-exclusion",
    `gantt
    title A Gantt Diagram Excluding Fri - Sat weekends
    dateFormat YYYY-MM-DD
    excludes weekends
    weekend friday
    section Section
        A task          :a1, 2024-01-01, 30d
        Another task    :after a1, 20d`,
  ],
  [
    "docs-tags-and-until",
    `gantt
    dateFormat  YYYY-MM-DD
    title       Adding GANTT diagram functionality to mermaid
    excludes    weekends
    section A section
    Completed task            :done,    des1, 2014-01-06,2014-01-08
    Active task               :active,  des2, 2014-01-09, 3d
    Future task               :         des3, after des2, 5d
    Future task2              :         des4, after des3, 5d
    section Critical tasks
    Completed task in the critical line :crit, done, 2014-01-06,24h
    Implement parser and jison          :crit, done, after des1, 2d
    Create tests for parser             :crit, active, 3d
    Future task in critical line        :crit, 5d
    Create tests for renderer           :2d
    Add to mermaid                      :until isadded
    Functionality added                 :milestone, isadded, 2014-01-25, 0d
    section Documentation
    Describe gantt syntax               :active, a1, after des1, 3d
    Add gantt diagram to demo page      :after a1  , 20h
    Add another diagram to demo page    :doc1, after a1  , 48h
    section Last section
    Describe gantt syntax               :after doc1, 3d
    Add gantt diagram to demo page      :20h
    Add another diagram to demo page    :48h`,
  ],
  [
    "docs-vertical-marker",
    `gantt
    dateFormat HH:mm
    axisFormat %H:%M
    Initial vert : vert, v1, 17:30, 2m
    Task A : 3m
    Task B : 8m
    Final vert : vert, v2, 17:58, 4m`,
  ],
];

const createUtcTime = (year: number, month: number, day: number, hour = 0, minute = 0): number => Date.UTC(year, month - 1, day, hour, minute);

describe("Gantt parser", () => {
  it("detects a Gantt chart from its header", () => {
    expect(detectDiagramKind("gantt\n  Task :2024-01-01, 1d")).toBe("gantt");
    expect(detectDiagramKind("%% plan\ngantt")).toBe("gantt");
  });

  it.each(DOCS_EXAMPLES.map(([id, text]) => ({ id, text })))("$id: the Mermaid documentation example parses without problems", ({ text }) => {
    const diagram = parseGanttDiagram(text);
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.tasks.every((t) => t.startTime !== null && t.endTime !== null)).toBe(true);
  });

  it("works out dates from start dates, durations, `after` and the previous task", () => {
    const diagram = parseGanttDiagram(DOCS_EXAMPLES[0][1]);
    const dates = diagram.tasks.map((t) => [t.name, t.startTime, t.endTime]);
    expect(dates).toEqual([
      ["A task", createUtcTime(2014, 1, 1), createUtcTime(2014, 1, 31)],
      ["Another task", createUtcTime(2014, 1, 31), createUtcTime(2014, 2, 20)],
      ["Task in Another", createUtcTime(2014, 1, 12), createUtcTime(2014, 1, 24)],
      ["another task", createUtcTime(2014, 1, 24), createUtcTime(2014, 2, 17)],
    ]);
    expect(diagram.title).toBe("A Gantt Diagram");
    expect(diagram.sections.map((s) => s.name)).toEqual(["Section", "Another"]);
    expect(diagram.tasks.map((t) => t.section)).toEqual(["s0", "s0", "s1", "s1"]);
  });

  it("reads tags, ids, `until` and the latest end of several `after` tasks", () => {
    const diagram = parseGanttDiagram(`gantt
  a :a, 2024-01-01, 2d
  b :crit, active, b, 2024-01-01, 5d
  c :c, after a b, 1d
  d :2024-01-02, until c`);
    const [, b, c, d] = diagram.tasks;
    expect(b.tags).toEqual(["crit", "active"]);
    expect(b.taskId).toBe("b");
    expect(c.start).toEqual({ type: "after", ids: ["a", "b"] });
    expect(c.startTime).toBe(createUtcTime(2024, 1, 6));
    expect(d.endTime).toBe(createUtcTime(2024, 1, 6));
  });

  it("skips excluded weekends in durations, but not for end dates", () => {
    const diagram = parseGanttDiagram(`gantt
  excludes weekends
  five days :2024-01-01, 5d
  fixed     :2024-01-01, 2024-01-08
  after     :1d`);
    const [five, fixed, after] = diagram.tasks;
    expect(five.endTime).toBe(createUtcTime(2024, 1, 8));
    expect(five.renderEndTime).toBe(createUtcTime(2024, 1, 6));
    expect(fixed.endTime).toBe(createUtcTime(2024, 1, 8));
    expect(after.startTime).toBe(createUtcTime(2024, 1, 8));
    expect(diagram.days.weekends).toBe(true);
  });

  it("counts end dates as included with `inclusiveEndDates`", () => {
    const diagram = parseGanttDiagram("gantt\n  inclusiveEndDates\n  t :2024-01-01, 2024-01-03");
    expect(diagram.tasks[0].endTime).toBe(createUtcTime(2024, 1, 4));
  });

  it.each([
    { id: "error-first-task-without-start", line: "First :3d", message: "first task needs a start date" },
    { id: "error-unknown-id", line: "Task :after nothing, 3d", message: "no task with the id nothing" },
    { id: "error-invalid-date", line: "Task :2024-02-30, 3d", message: "Expected a date like" },
    { id: "error-invalid-end", line: "Task :2024-02-01, soon", message: "Expected a date like" },
    { id: "error-no-data", line: "Task :", message: "Expected a duration or an end" },
    { id: "error-too-many-items", line: "Task :a, b, 2024-01-01, 3d", message: "Too many items" },
    { id: "error-unreadable-line", line: "this is not a task", message: "Cannot read this line" },
    { id: "warning-click", line: "click a href https://example.com", message: "kept in the text" },
  ])("$id: a problem is reported on its line and the rest still renders", ({ line, message }) => {
    // A task with a date comes first, except where the first task itself is the problem.
    const base = line.startsWith("First") ? "" : "  Base :base, 2024-01-01, 1d\n";
    const diagram = parseGanttDiagram(`gantt\n${base}  ${line}\n  Last :2024-02-01, 1d`);
    expect(diagram.diagnostics.map((d) => d.message).join("\n")).toContain(message);
    expect(diagram.tasks.find((t) => t.name === "Last")?.startTime).toBe(createUtcTime(2024, 2, 1));
  });

  it.each([
    { id: "acc-title", text: "accTitle: Release plan" },
    { id: "acc-descr", text: "accDescr: Tasks of the release" },
    { id: "acc-descr-block", text: "accDescr {\n    Tasks of\n    the release\n  }" },
  ])("$id: accessibility texts are kept and are no tasks", ({ text }) => {
    const diagram = parseGanttDiagram(`gantt\n  ${text}\n  a :2024-01-01, 1d`);
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.tasks.map((t) => t.name)).toEqual(["a"]);
  });

  it("reports tasks that depend on each other in a circle", () => {
    const diagram = parseGanttDiagram("gantt\n  a :a, after b, 1d\n  b :b, after a, 1d");
    expect(diagram.diagnostics.map((d) => d.message)).toEqual(["“a” depends on itself through `after` or `until`.", "“b” depends on itself through `after` or `until`."]);
  });

  it("refuses a date format it cannot read, with one error", () => {
    const diagram = parseGanttDiagram("gantt\n  dateFormat YYYY-Q\n  a :2024-1, 1d\n  b :1d");
    expect(diagram.dateFormat).toBeNull();
    expect(diagram.diagnostics).toHaveLength(1);
  });

  it("starts new diagrams from an example without problems", () => {
    const diagram = parseGanttDiagram(GANTT_SAMPLE);
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.tasks).toHaveLength(8);
    // Testing starts after the later of Frontend and Backend.
    const testing = diagram.tasks.find((t) => t.taskId === "test")!;
    const ends = diagram.tasks.filter((t) => t.taskId === "fe" || t.taskId === "be").map((t) => t.endTime!);
    expect(testing.startTime).toBe(Math.max(...ends));
  });
});
