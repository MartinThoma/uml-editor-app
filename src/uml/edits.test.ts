import { describe, expect, it } from "vitest";
import {
  addClass,
  addMember,
  addNote,
  addRelation,
  deleteClass,
  deleteMember,
  deleteRelation,
  findClass,
  renameClass,
  setClassKind,
  setRelationType,
  swapRelationEnds,
  updateMember,
  updateRelation,
} from "./edits";
import { parseDiagram } from "./parser";

const BASE = `classDiagram
  %% Keep this comment
  class Order {
    +int id
    +total() float
  }
  class Customer
  Customer "1" --> "*" Order : places
  Order : +status String
`;

function apply(text: string, edit: (text: string, diagram: ReturnType<typeof parseDiagram>) => string): string {
  const result = edit(text, parseDiagram(text));
  expect(parseDiagram(result).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return result;
}

describe("Write-back of canvas edits", () => {
  it("adds a class at the end with the statements' indentation", () => {
    const out = apply(BASE, (t, d) => addClass(t, d, "Invoice"));
    expect(out).toBe(BASE + "  class Invoice\n");
  });

  it("adds a header when the text is empty", () => {
    expect(apply("", (t, d) => addClass(t, d, "First", "interface"))).toBe("classDiagram\n  class First {\n    <<interface>>\n  }\n");
  });

  it("renames a class everywhere it is mentioned and nowhere else", () => {
    const out = apply(BASE, (t, d) => renameClass(t, findClass(d, "Order")!, "Purchase"));
    expect(out).toContain("class Purchase {");
    expect(out).toContain('Customer "1" --> "*" Purchase : places');
    expect(out).toContain("Purchase : +status String");
    expect(out).toContain("%% Keep this comment");
    expect(out).not.toContain("Order");
  });

  it("quotes a new class name with backticks when it contains spaces", () => {
    const out = apply(BASE, (t, d) => renameClass(t, findClass(d, "Customer")!, "Key Account"));
    expect(out).toContain("class `Key Account`");
    expect(parseDiagram(out).classes.map((c) => c.name)).toContain("Key Account");
  });

  it("adds attributes after the last attribute and methods at the end of the body", () => {
    let out = apply(BASE, (t, d) => addMember(t, d, findClass(d, "Order")!, "+Date created"));
    out = apply(out, (t, d) => addMember(t, d, findClass(d, "Order")!, "+cancel() void"));
    expect(out).toContain("class Order {\n    +int id\n    +Date created\n    +total() float\n    +cancel() void\n  }");
  });

  it("opens a body for a class declared without one", () => {
    const out = apply(BASE, (t, d) => addMember(t, d, findClass(d, "Customer")!, "+String name"));
    expect(out).toContain("  class Customer {\n    +String name\n  }\n");
  });

  it("declares a class that was only mentioned in a relation when a member is added", () => {
    const text = "classDiagram\n  A --> B\n";
    const out = apply(text, (t, d) => addMember(t, d, findClass(d, "B")!, "+x"));
    expect(out).toBe("classDiagram\n  A --> B\n  class B {\n    +x\n  }\n");
  });

  it("edits and deletes members in place, including members written as Class : member", () => {
    let out = apply(BASE, (t, d) => updateMember(t, findClass(d, "Order")!.members[0], "+long id"));
    expect(out).toContain("+long id");
    const status = findClass(parseDiagram(out), "Order")!.members.find((m) => m.text.includes("status"))!;
    out = apply(out, (t) => deleteMember(t, status));
    expect(out).not.toContain("status");
    expect(out.endsWith("places\n")).toBe(true);
  });

  it("deletes a class with its relations and member lines but keeps comments", () => {
    const out = apply(BASE, (t, d) => deleteClass(t, d, findClass(d, "Order")!));
    expect(out).toBe("classDiagram\n  %% Keep this comment\n  class Customer\n");
  });

  it.each([
    { id: "plain-to-interface-with-body", name: "Order", kind: "interface" as const, expected: "class Order {\n    <<interface>>\n    +int id" },
    { id: "plain-to-abstract-without-body", name: "Customer", kind: "abstract" as const, expected: "class Customer\n  <<abstract>> Customer\n" },
  ])("sets the class kind through a stereotype ($id)", ({ name, kind, expected }) => {
    const out = apply(BASE, (t, d) => setClassKind(t, d, findClass(d, name)!, kind));
    expect(out).toContain(expected);
    expect(parseDiagram(out).classes.find((c) => c.name === name)!.stereotype).toBe(kind);
  });

  it("changes and removes an existing stereotype", () => {
    const text = "classDiagram\n  class A {\n    <<interface>>\n    +x\n  }\n";
    const out = apply(text, (t, d) => setClassKind(t, d, d.classes[0], "enumeration"));
    expect(out).toContain("<<enumeration>>");
    expect(apply(out, (t, d) => setClassKind(t, d, d.classes[0], "class"))).toBe("classDiagram\n  class A {\n    +x\n  }\n");
  });

  it("adds a relation with the decoration at the target end", () => {
    const out = apply(BASE, (t, d) => addRelation(t, d, "Order", "Customer", "composition"));
    expect(out.endsWith("  Order --* Customer\n")).toBe(true);
  });

  it("changes a relation's type on the side that carries the decoration", () => {
    const text = "classDiagram\n  Animal <|-- Duck\n";
    const out = apply(text, (t, d) => setRelationType(t, d.relations[0], "realization"));
    expect(out).toBe("classDiagram\n  Animal <|.. Duck\n");
  });

  it("swaps relation ends together with the cardinalities", () => {
    const out = apply(BASE, (t, d) => swapRelationEnds(t, d.relations[0]));
    expect(out).toContain('Customer "*" <-- "1" Order : places');
  });

  it("updates cardinalities and labels and deletes relations", () => {
    let out = apply(BASE, (t, d) => updateRelation(t, d.relations[0], { fromCardinality: "", label: "orders" }));
    expect(out).toContain('Customer --> "*" Order : orders');
    out = apply(out, (t, d) => deleteRelation(t, d.relations[0]));
    expect(out).not.toContain("-->");
  });

  it("adds a note for a class with line breaks", () => {
    const out = apply(BASE, (t, d) => addNote(t, d, 'Line one\nsays "hi"', "Order"));
    expect(out).toContain("note for Order \"Line one\\nsays 'hi'\"");
    expect(parseDiagram(out).notes[0].text).toBe("Line one\nsays 'hi'");
  });

  it("appends inside a Markdown fence instead of after it", () => {
    const text = "```mermaid\nclassDiagram\n  A --> B\n```\n";
    expect(apply(text, (t, d) => addClass(t, d, "C"))).toBe("```mermaid\nclassDiagram\n  A --> B\n  class C\n```\n");
  });
});
