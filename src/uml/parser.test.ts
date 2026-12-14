import { describe, expect, it } from "vitest";
import { formatMemberText, getClassKind, getClassTitle } from "./model";
import { parseDiagram } from "./parser";

const SAMPLE = `classDiagram
  direction LR
  %% A comment
  class Animal {
    <<abstract>>
    +String name
    -int age$
    +makeSound()* void
    +getAge() int
  }
  class Duck
  <<interface>> Swimmer
  Animal <|-- Duck
  Duck ..|> Swimmer
  Pond "1" o-- "*" Duck : contains
  Duck : +swim()
  note for Duck "can fly\\ncan swim"
`;

describe("Mermaid class diagram parser", () => {
  it("reads classes, members, stereotypes, relations and notes", () => {
    const diagram = parseDiagram(SAMPLE);
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.direction).toBe("LR");
    expect(diagram.classes.map((c) => c.name)).toEqual(["Animal", "Duck", "Swimmer", "Pond"]);
    const animal = diagram.classes[0];
    expect(getClassKind(animal.stereotype)).toBe("abstract");
    expect(animal.members.map((m) => [m.kind, m.visibility, m.isStatic, m.isAbstract])).toEqual([
      ["attribute", "+", false, false],
      ["attribute", "-", true, false],
      ["method", "+", false, true],
      ["method", "+", false, false],
    ]);
    expect(getClassKind(diagram.classes[2].stereotype)).toBe("interface");
    expect(diagram.classes[1].members.map((m) => m.text)).toEqual(["+swim()"]);
    expect(diagram.notes).toHaveLength(1);
    expect(diagram.notes[0].text).toBe("can fly\ncan swim");
    expect(diagram.notes[0].forClass).toBe("Duck");
  });

  it("reads relation ends, line style, cardinalities and labels", () => {
    const diagram = parseDiagram(SAMPLE);
    const [inherit, realize, aggregate] = diagram.relations;
    expect(inherit).toMatchObject({ from: "Animal", to: "Duck", fromEnd: "triangle", toEnd: "none", dashed: false });
    expect(realize).toMatchObject({ from: "Duck", to: "Swimmer", fromEnd: "none", toEnd: "triangle", dashed: true });
    expect(aggregate).toMatchObject({ fromEnd: "diamond-hollow", fromCardinality: "1", toCardinality: "*", label: "contains" });
    expect(SAMPLE.slice(aggregate.span.from, aggregate.span.to)).toBe('Pond "1" o-- "*" Duck : contains');
  });

  it.each([
    { id: "inheritance-left", op: "<|--", fromEnd: "triangle", toEnd: "none", dashed: false },
    { id: "inheritance-right", op: "--|>", fromEnd: "none", toEnd: "triangle", dashed: false },
    { id: "composition", op: "*--", fromEnd: "diamond-filled", toEnd: "none", dashed: false },
    { id: "aggregation-right", op: "--o", fromEnd: "none", toEnd: "diamond-hollow", dashed: false },
    { id: "association", op: "-->", fromEnd: "none", toEnd: "arrow", dashed: false },
    { id: "dependency", op: "..>", fromEnd: "none", toEnd: "arrow", dashed: true },
    { id: "realization", op: "..|>", fromEnd: "none", toEnd: "triangle", dashed: true },
    { id: "solid-link", op: "--", fromEnd: "none", toEnd: "none", dashed: false },
    { id: "dashed-link", op: "..", fromEnd: "none", toEnd: "none", dashed: true },
    { id: "two-way", op: "<-->", fromEnd: "arrow", toEnd: "arrow", dashed: false },
    { id: "lollipop", op: "()--", fromEnd: "lollipop", toEnd: "none", dashed: false },
  ])("reads the relation operator $op ($id)", ({ op, fromEnd, toEnd, dashed }) => {
    const diagram = parseDiagram(`classDiagram\nA ${op} B\n`);
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.relations[0]).toMatchObject({ from: "A", to: "B", fromEnd, toEnd, dashed });
  });

  it("keeps rendering the rest of the diagram when one line is invalid", () => {
    const diagram = parseDiagram("classDiagram\nclass A\nthis is ??? wrong\nA --> B\n");
    expect(diagram.classes.map((c) => c.name)).toEqual(["A", "B"]);
    expect(diagram.diagnostics).toHaveLength(1);
    expect(diagram.diagnostics[0]).toMatchObject({ severity: "error", from: 21 });
  });

  it("reports a class body that is never closed", () => {
    const diagram = parseDiagram("classDiagram\nclass A {\n  +x\n");
    expect(diagram.diagnostics.map((d) => d.message)).toEqual([expect.stringContaining("never closed")]);
  });

  it("warns when the classDiagram header is missing", () => {
    const diagram = parseDiagram("class A\n");
    expect(diagram.diagnostics).toEqual([expect.objectContaining({ severity: "warning" })]);
    expect(diagram.classes).toHaveLength(1);
  });

  it("reads labels, generics, backtick names, namespaces and Markdown fences", () => {
    const diagram = parseDiagram(
      '```mermaid\nclassDiagram\nnamespace Shapes {\n  class Square~Shape~\n  class `My Class`["Pretty label"]\n}\nSquare --> `My Class`\n```\n',
    );
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.classes.map(getClassTitle)).toEqual(["Square<Shape>", "Pretty label"]);
    expect(diagram.classes[0].namespace).toBe("Shapes");
    expect(diagram.relations[0].to).toBe("My Class");
  });

  it("shows methods with their return type after a colon", () => {
    const diagram = parseDiagram("classDiagram\nclass A {\n  +getItems(int max) List~Item~$\n  +String name\n}\n");
    const [method, attribute] = diagram.classes[0].members;
    expect(formatMemberText(method)).toBe("+getItems(int max) : List<Item>");
    expect(method.isStatic).toBe(true);
    expect(formatMemberText(attribute)).toBe("+String name");
  });

  it("warns about styling statements instead of failing", () => {
    const diagram = parseDiagram("classDiagram\nclass A\nstyle A fill:#f9f\n");
    expect(diagram.diagnostics).toEqual([expect.objectContaining({ severity: "warning" })]);
  });
});
