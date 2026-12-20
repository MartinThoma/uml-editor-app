import { describe, expect, it } from "vitest";
import { detectDiagramKind } from "../common/source";
import { SEQUENCE_SAMPLE } from "../common/samples";
import { parseSequenceDiagram } from "./parser";

/** Examples from the Mermaid documentation (mermaid.js.org/syntax/sequenceDiagram.html). */
const DOCS_EXAMPLES: [string, string][] = [
  [
    "docs-stereotypes-and-aliases",
    `sequenceDiagram
    participant API@{ "type": "boundary" } as Public API
    actor DB@{ "type": "database" } as User Database
    participant Svc@{ "type": "control" } as Auth Service
    API->>Svc: Authenticate
    Svc->>DB: Query user
    DB-->>Svc: User data
    Svc-->>API: Token`,
  ],
  [
    "docs-activations",
    `sequenceDiagram
    Alice->>+John: Hello John, how are you?
    Alice->>+John: John, can you hear me?
    John-->>-Alice: Hi Alice, I can hear you!
    John-->>-Alice: I feel great!`,
  ],
  [
    "docs-line-breaks",
    `sequenceDiagram
    Alice->John: Hello John,<br/>how are you?
    Note over Alice,John: A typical interaction<br/>But now in two lines`,
  ],
  [
    "docs-alt-and-opt",
    `sequenceDiagram
    Alice->>Bob: Hello Bob, how are you?
    alt is sick
        Bob->>Alice: Not so good :(
    else is well
        Bob->>Alice: Feeling fresh like a daisy
    end
    opt Extra response
        Bob->>Alice: Thanks for asking
    end`,
  ],
  [
    "docs-critical",
    `sequenceDiagram
    critical Establish a connection to the DB
        Service-->DB: connect
    option Network timeout
        Service-->Service: Log error
    option Credentials rejected
        Service-->Service: Log different error
    end`,
  ],
  [
    "docs-nested-rect",
    `sequenceDiagram
    participant Alice
    participant John

    rect rgba(100, 149, 237, 0.2)
    note right of Alice: Alice calls John.
    Alice->>+John: Hello John, how are you?
    rect rgba(155, 89, 182, 0.2)
    Alice->>+John: John, can you hear me?
    John-->>-Alice: Hi Alice, I can hear you!
    end
    John-->>-Alice: I feel great!
    end
    Alice ->>+ John: Did you want to go to the game tonight?
    John -->>- Alice: Yeah! See you there.`,
  ],
  [
    "docs-loop-and-autonumber",
    `sequenceDiagram
    autonumber
    Alice->>John: Hello John, how are you?
    loop HealthCheck
        John->>John: Fight against hypochondria
    end
    Note right of John: Rational thoughts!
    John-->>Alice: Great!
    John->>Bob: How about you?
    Bob-->>John: Jolly good!`,
  ],
  [
    "docs-par",
    `sequenceDiagram
    par Alice to Bob
        Alice->>Bob: Hello guys!
    and Alice to John
        Alice->>John: Hello guys!
    end
    Bob-->>Alice: Hi Alice!
    John-->>Alice: Hi Alice!`,
  ],
];

describe("parseSequenceDiagram", () => {
  it.each(DOCS_EXAMPLES)("%s parses without problems", (_id, source) => {
    const diagram = parseSequenceDiagram(source);
    expect(diagram.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(diagram.messages.length + diagram.notes.length).toBeGreaterThan(0);
  });

  it("orders participants by first mention and reads aliases and kinds", () => {
    const d = parseSequenceDiagram("sequenceDiagram\n  actor U as User\n  U->>Shop: order\n  participant Bank\n  Shop->>Bank: pay\n");
    expect(d.participants.map((p) => [p.id, p.kind, p.label])).toEqual([
      ["U", "actor", "User"],
      ["Shop", "participant", null],
      ["Bank", "participant", null],
    ]);
  });

  it("reads arrows, activation markers and message text with its span", () => {
    const source = "sequenceDiagram\n  Alice-->>-Bob: Fine, thanks\n  Bob-x Alice\n";
    const d = parseSequenceDiagram(source);
    const [first, second] = d.messages;
    expect(first.arrow.token).toBe("-->>");
    expect(first.deactivate).toBe(true);
    expect(source.slice(first.textSpan!.from, first.textSpan!.to)).toBe("Fine, thanks");
    expect(source.slice(first.fromSpan.from, first.fromSpan.to)).toBe("Alice");
    expect(second.arrow.head).toBe("cross");
    expect(second.text).toBe("");
  });

  it("nests blocks and records their branches", () => {
    const d = parseSequenceDiagram("sequenceDiagram\n  alt ok\n    loop retry\n      A->>B: x\n    end\n  else failed\n    B->>A: y\n  end\n");
    expect(d.blocks.map((b) => [b.kind, b.label, b.parent])).toEqual([
      ["alt", "ok", null],
      ["loop", "retry", "b0"],
    ]);
    expect(d.blocks[0].branches.map((b) => b.label)).toEqual(["failed"]);
    expect(d.messages.map((m) => m.parent)).toEqual(["b1", "b0"]);
  });

  it.each([
    ["error-unclosed-block", "sequenceDiagram\n  loop forever\n  A->>B: x\n", "error"],
    ["error-else-outside-alt", "sequenceDiagram\n  else nope\n", "error"],
    ["error-unreadable-line", "sequenceDiagram\n  A >> B\n", "error"],
    ["warning-box-not-drawn", "sequenceDiagram\n  box Aqua Team\n  participant A\n  end\n", "warning"],
    ["warning-missing-header", "A->>B: hi\n", "warning"],
  ])("%s is reported", (_id, source, severity) => {
    const d = parseSequenceDiagram(source);
    expect(d.diagnostics.some((x) => x.severity === severity)).toBe(true);
  });
});

describe("detectDiagramKind", () => {
  it.each([
    ["class-header", "classDiagram\n  A <|-- B", "class"],
    ["no-header-is-class", "class A", "class"],
    ["sequence-after-front-matter", "---\ntitle: x\n---\n%% comment\nsequenceDiagram\n", "sequence"],
    ["state-v2", "stateDiagram-v2\n  [*] --> A", "state"],
    ["state-in-markdown-fence", "```mermaid\nstateDiagram\n  A --> B\n```", "state"],
  ])("%s", (_id, text, kind) => {
    expect(detectDiagramKind(text)).toBe(kind);
  });
});

describe("Example for new sequence diagrams", () => {
  it("parses without errors or warnings and uses participants, frames, notes and activations", () => {
    const diagram = parseSequenceDiagram(SEQUENCE_SAMPLE);
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.participants.map((p) => p.label)).toEqual(["Customer", "Shop", "Payment"]);
    expect(diagram.blocks.map((b) => b.kind)).toEqual(["alt", "loop"]);
    expect(diagram.notes).toHaveLength(1);
    expect(diagram.messages.some((m) => m.activate)).toBe(true);
  });
});
