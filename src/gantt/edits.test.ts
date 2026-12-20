import { describe, expect, it } from "vitest";
import {
  addDependency,
  addSection,
  addTask,
  checkDependsOn,
  checkValidName,
  checkValidTaskId,
  createUniqueTaskId,
  deleteSection,
  deleteTasks,
  moveTask,
  moveTaskStart,
  moveTaskToSection,
  renameSection,
  renameTask,
  setTaskEnd,
  toggleExcludeWeekends,
  updateTask,
} from "./edits";
import type { GanttDiagram } from "./model";
import { parseGanttDiagram } from "./parser";

const CHART = `gantt
    title Plan
    dateFormat YYYY-MM-DD
    %% comment stays
    section Design
        Research   :res, 2024-01-01, 5d
        Sketches   :after res, 3d
    section Build
        Code       :code, 2024-01-10, 2024-01-20
        Review     :2d
`;

const createUtcTime = (year: number, month: number, day: number): number => Date.UTC(year, month - 1, day);

/** Apply an edit to CHART and parse the result, which must have no problems. */
function applyEdit(edit: (text: string, diagram: GanttDiagram) => string, text = CHART): { text: string; diagram: GanttDiagram } {
  const next = edit(text, parseGanttDiagram(text));
  const diagram = parseGanttDiagram(next);
  expect(diagram.diagnostics).toEqual([]);
  return { text: next, diagram };
}

function getTask(diagram: GanttDiagram, name: string) {
  return diagram.tasks.find((t) => t.name === name)!;
}

describe("Gantt edits", () => {
  it("adds a task at the end of a section, with the indentation of the other tasks", () => {
    const { text } = applyEdit((t, d) => addTask(t, d, { name: "Mockups", section: "s0", data: { tags: [], taskId: null, start: { type: "previous" }, end: { type: "duration", text: "2d", duration: { amount: 2, unit: "d" } } } }));
    expect(text).toContain("        Sketches   :after res, 3d\n        Mockups :2d\n    section Build");
  });

  it("adds a task right after another one", () => {
    const { text } = applyEdit((t, d) =>
      addTask(t, d, { name: "Deploy", section: null, after: "t2", data: { tags: ["crit"], taskId: null, start: { type: "after", ids: ["code"] }, end: { type: "duration", text: "1d", duration: { amount: 1, unit: "d" } } } }),
    );
    expect(text).toContain("Code       :code, 2024-01-10, 2024-01-20\n        Deploy :crit, after code, 1d\n        Review");
  });

  it("adds the first task and a section to an empty chart", () => {
    const withTask = applyEdit((t, d) => addTask(t, d, { name: "Start", section: null, data: { tags: [], taskId: null, start: { type: "date", text: "2024-05-01" }, end: { type: "duration", text: "3d", duration: { amount: 3, unit: "d" } } } }), "");
    expect(withTask.text).toBe("gantt\n  Start :2024-05-01, 3d\n");
    const withSection = applyEdit((t, d) => addSection(t, d, "Later"), withTask.text);
    expect(withSection.text).toBe("gantt\n  Start :2024-05-01, 3d\n  section Later\n");
  });

  it("adds a section after the last one, with the indentation of sections", () => {
    const { text } = applyEdit((t, d) => addSection(t, d, "Launch"));
    expect(text.endsWith("        Review     :2d\n    section Launch\n")).toBe(true);
  });

  it("renames a task and a section in place", () => {
    const renamed = applyEdit((t, d) => renameTask(t, getTask(d, "Code"), "Implementation"));
    expect(renamed.text).toContain("Implementation       :code, 2024-01-10, 2024-01-20");
    const section = applyEdit((t, d) => renameSection(t, d.sections[1], "Development"));
    expect(section.text).toContain("    section Development\n");
  });

  it("changes a task's id and every `after` that named it", () => {
    const { text, diagram } = applyEdit((t, d) => updateTask(t, d, getTask(d, "Research"), { taskId: "study" }));
    expect(text).toContain("Research   :study, 2024-01-01, 5d");
    expect(text).toContain("Sketches   :after study, 3d");
    expect(getTask(diagram, "Sketches").startTime).toBe(createUtcTime(2024, 1, 6));
  });

  it("writes the start date of a task that gets an id but follows the previous task", () => {
    const { text } = applyEdit((t, d) => updateTask(t, d, getTask(d, "Review"), { taskId: "rev", tags: ["done"] }));
    expect(text).toContain("Review     :done, rev, 2024-01-20, 2d");
  });

  it("moves a task to a new start date, shifting an end date along", () => {
    const moved = applyEdit((t, d) => moveTaskStart(t, d, getTask(d, "Code"), createUtcTime(2024, 1, 12)));
    expect(moved.text).toContain("Code       :code, 2024-01-12, 2024-01-22");
    // A task that started after another one now has its own date.
    const sketches = applyEdit((t, d) => moveTaskStart(t, d, getTask(d, "Sketches"), createUtcTime(2024, 1, 8)));
    expect(sketches.text).toContain("Sketches   :2024-01-08, 3d");
  });

  it("changes where a task ends: an end date, or a duration", () => {
    const date = applyEdit((t, d) => setTaskEnd(t, d, getTask(d, "Code"), createUtcTime(2024, 1, 25)));
    expect(date.text).toContain("Code       :code, 2024-01-10, 2024-01-25");
    const duration = applyEdit((t, d) => setTaskEnd(t, d, getTask(d, "Research"), createUtcTime(2024, 1, 8)));
    expect(duration.text).toContain("Research   :res, 2024-01-01, 7d");
  });

  it("counts only included days when a resize writes a duration", () => {
    const text = "gantt\n  excludes weekends\n  Task :2024-01-01, 3d\n";
    // Monday to the next Monday is five working days.
    const { text: next } = applyEdit((t, d) => setTaskEnd(t, d, d.tasks[0], createUtcTime(2024, 1, 8)), text);
    expect(next).toContain("Task :2024-01-01, 5d");
  });

  it("lets a task start after another one, giving that one an id and keeping the length", () => {
    const { text, diagram } = applyEdit((t, d) => addDependency(t, d, getTask(d, "Sketches"), getTask(d, "Code")));
    expect(text).toContain("Sketches   :sketches, after res, 3d");
    expect(text).toContain("Code       :code, after sketches, 10d");
    expect(getTask(diagram, "Code").startTime).toBe(createUtcTime(2024, 1, 9));
  });

  it("finds tasks that depend on each other, also through the previous task", () => {
    const diagram = parseGanttDiagram(CHART);
    expect(checkDependsOn(diagram, getTask(diagram, "Sketches"), getTask(diagram, "Research"))).toBe(true);
    expect(checkDependsOn(diagram, getTask(diagram, "Review"), getTask(diagram, "Code"))).toBe(true);
    expect(checkDependsOn(diagram, getTask(diagram, "Research"), getTask(diagram, "Sketches"))).toBe(false);
  });

  it("deletes a task and keeps the tasks that followed it where they are", () => {
    const { text, diagram } = applyEdit((t, d) => deleteTasks(t, d, [getTask(d, "Research")]));
    expect(text).not.toContain("Research");
    expect(text).toContain("Sketches   :2024-01-06, 3d");
    expect(getTask(diagram, "Sketches").startTime).toBe(createUtcTime(2024, 1, 6));
    expect(text).toContain("%% comment stays");
  });

  it("deletes a task and keeps the task that followed it on its date", () => {
    const text = "gantt\n  A :2024-01-01, 5d\n  B :3d\n  C :2d\n  D :1d\n";
    const { text: next, diagram } = applyEdit((t, d) => deleteTasks(t, d, [d.tasks[1]]), text);
    expect(next).toBe("gantt\n  A :2024-01-01, 5d\n  C :2024-01-09, 2d\n  D :1d\n");
    expect(getTask(diagram, "D").startTime).toBe(createUtcTime(2024, 1, 11));
  });

  it("deletes a section with its tasks", () => {
    const { text } = applyEdit((t, d) => deleteSection(t, d, d.sections[0]));
    expect(text).toBe(`gantt
    title Plan
    dateFormat YYYY-MM-DD
    %% comment stays
    section Build
        Code       :code, 2024-01-10, 2024-01-20
        Review     :2d
`);
  });

  it("moves a task down past another task, and past a section line into the next section", () => {
    const once = applyEdit((t, d) => moveTask(t, d, getTask(d, "Research"), 1));
    expect(once.text).toContain("        Sketches   :after res, 3d\n        Research   :res, 2024-01-01, 5d\n    section Build");
    const twice = applyEdit((t, d) => moveTask(t, d, getTask(d, "Research"), 1), once.text);
    expect(twice.text).toContain("    section Build\n        Research   :res, 2024-01-01, 5d\n        Code");
    expect(getTask(twice.diagram, "Research").section).toBe("s1");
  });

  it("writes the start date of a task that becomes the first one", () => {
    const text = "gantt\n  A :2024-01-01, 2d\n  B :3d\n";
    const { text: next } = applyEdit((t, d) => moveTask(t, d, d.tasks[1], -1), text);
    expect(next).toBe("gantt\n  B :2024-01-03, 3d\n  A :2024-01-01, 2d\n");
  });

  it("moves a task to another section without changing its dates", () => {
    const { text, diagram } = applyEdit((t, d) => moveTaskToSection(t, d, getTask(d, "Review"), "s0"));
    expect(text).toContain("        Sketches   :after res, 3d\n        Review :2024-01-20, 2d\n    section Build");
    expect(getTask(diagram, "Review").startTime).toBe(createUtcTime(2024, 1, 20));
  });

  it("turns excluded weekends on after the date format and off again", () => {
    const on = applyEdit((t, d) => toggleExcludeWeekends(t, d));
    expect(on.text).toContain("    dateFormat YYYY-MM-DD\n    excludes weekends\n");
    expect(on.diagram.days.weekends).toBe(true);
    const off = applyEdit((t, d) => toggleExcludeWeekends(t, d), on.text);
    expect(off.text).toBe(CHART);
    const mixed = applyEdit((t, d) => toggleExcludeWeekends(t, d), CHART.replace("    %% comment", "    excludes weekends, 2024-01-15\n    %% comment"));
    expect(mixed.text).toContain("    excludes 2024-01-15\n");
  });

  it("creates ids from names that read back as ids", () => {
    const diagram = parseGanttDiagram(CHART);
    expect(createUniqueTaskId(diagram, "Design review")).toBe("design-review");
    expect(createUniqueTaskId(diagram, "Research")).toBe("research");
    expect(createUniqueTaskId(parseGanttDiagram("gantt\n  x :research, 2024-01-01, 1d"), "Research")).toBe("research-2");
    expect(createUniqueTaskId(diagram, "3d")).toBe("task-3d");
    expect(createUniqueTaskId(diagram, "done")).toBe("task-done");
    expect(createUniqueTaskId(diagram, "Ärger")).toBe("arger");
  });

  it.each([
    { id: "plain", value: "a1", valid: true },
    { id: "with-dash", value: "design-review", valid: true },
    { id: "tag", value: "crit", valid: false },
    { id: "duration", value: "5d", valid: false },
    { id: "space", value: "a b", valid: false },
  ])("$id: task ids are checked before they are written", ({ value, valid }) => {
    expect(checkValidTaskId(value)).toBe(valid);
  });

  it("refuses names with a colon, a semicolon or a hash", () => {
    expect(checkValidName("Design: phase 1")).toBe(false);
    expect(checkValidName("Design #1")).toBe(false);
    expect(checkValidName("Design (phase 1)")).toBe(true);
  });
});
