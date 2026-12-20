import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const SEQUENCE = `sequenceDiagram
  title Checkout
  participant A as Alice
  participant B as Bob
  A->>+B: Order
  loop Until paid
    B-->>A: Invoice
  end
  Note right of B: Waits
  B-->>-A: Receipt
`;

/** With a `rect` highlight, whose opacity is a palette variable. */
const SEQUENCE_WITH_RECT = SEQUENCE.replace("  B-->>-A: Receipt\n", "  rect rgb(200, 220, 255)\n    B-->>-A: Receipt\n  end\n");

const STATE = `stateDiagram-v2
  [*] --> Idle
  Idle --> Busy : start
  state Busy {
    [*] --> Working
    Working --> [*]
  }
  Busy --> [*]
  note right of Idle : Waits
`;

async function getEditorText(page: Page): Promise<string> {
  return page.locator(".cm-content").evaluate((el) => (el as HTMLElement).innerText.replace(/ /g, " "));
}

/** Replace the text and zoom the diagram to fit. */
async function showText(page: Page, text: string): Promise<void> {
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(text);
  await focusDiagram(page);
  await page.keyboard.press("f");
}

/** Move the keyboard focus to the canvas (Alt+2 focuses it in the next frame). */
async function focusDiagram(page: Page): Promise<void> {
  await page.keyboard.press("Alt+2");
  await expect(page.locator(".diagram-canvas")).toBeFocused();
}

async function getCenter(locator: Locator): Promise<{ x: number; y: number }> {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Drag the connect handle of the selection to a point, in small steps. */
async function dragHandleTo(page: Page, target: { x: number; y: number }): Promise<void> {
  const hb = (await page.locator("[data-connect-handle] .connect-dot").boundingBox())!;
  const start = { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(start.x + ((target.x - start.x) * i) / 10, start.y + ((target.y - start.y) * i) / 10);
  await page.mouse.up();
}

/** A point in empty canvas space near the right edge. */
async function getEmptySpot(page: Page, y = 0.3): Promise<{ x: number; y: number }> {
  const box = (await page.locator(".diagram-canvas").boundingBox())!;
  return { x: box.x + box.width - 80, y: box.y + box.height * y };
}

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('.diagram-canvas [data-class-id="Shape"]').waitFor();
});

test("New starts a sequence or state diagram from an example as a new saved diagram", async ({ page }) => {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /Sequence diagram/ }).click();
  await expect(page.locator(".cm-content")).toContainText("title Online order");
  await expect(page.locator('.diagram-canvas [data-participant-id="p:C"]')).toHaveCount(2);
  await expect(page.locator(".statusbar")).toContainText("3 participants · 8 messages");
  await expect(page.getByRole("button", { name: "Participant", exact: false }).first()).toBeVisible();

  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /State diagram/ }).click();
  await expect(page.locator(".cm-content")).toContainText('state "In review" as Review');
  await expect(page.locator('.diagram-canvas [data-state-id="Published"]')).toBeVisible();
  await expect(page.locator(".statusbar")).toContainText("7 states · 10 transitions");

  // A new class diagram is empty; the others are kept in the list.
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /Class diagram/ }).click();
  expect((await getEditorText(page)).trim()).toBe("classDiagram");
  await expect(page.locator(".canvas-empty")).toContainText("add a class");
  await page.getByRole("button", { name: /^Diagrams:/ }).click();
  const list = page.getByRole("dialog", { name: "Saved diagrams" });
  await expect(list.locator(".diagram-name")).toHaveText(["Untitled", "Draft", "Online order", "Shape"]);
  await list.getByRole("button", { name: /^Online order/ }).click();
  await expect(page.locator(".cm-content")).toContainText("title Online order");
});

test("a sequence diagram renders lifelines, messages, frames and notes", async ({ page }) => {
  await showText(page, SEQUENCE);
  await expect(page.locator('.diagram-canvas [data-participant-id="p:A"]')).toHaveCount(2);
  await expect(page.locator(".diagram-canvas [data-message-id]")).toHaveCount(3);
  await expect(page.locator(".diagram-canvas [data-block-id]")).toContainText("loop");
  await expect(page.locator(".diagram-canvas [data-note-id]")).toContainText("Waits");
  await expect(page.locator(".diagram-canvas .seq-activations rect")).toHaveCount(1);
  await expect(page.locator(".statusbar")).toContainText("2 participants · 3 messages");

  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Help" });
  await expect(help.getByRole("link", { name: "Mermaid sequence diagram" })).toBeVisible();
  await expect(help).toContainText("Drag a participant sideways");
});

test("sequence canvas edits are written back to the text", async ({ page }) => {
  await showText(page, SEQUENCE);

  // Double-click empty space: a new participant with its name in edit mode.
  const spot = await getEmptySpot(page);
  await page.mouse.dblclick(spot.x, spot.y);
  const name = page.locator(".inline-edit[aria-label=\"Participant name\"]");
  await expect(name).toBeFocused();
  await name.fill("Carol");
  await name.press("Enter");
  await expect(page.locator(".cm-content")).toContainText("participant Carol");
  await page.keyboard.press("f");

  // From Alice's handle to Bob's lifeline, below everything: a message at the end.
  await page.locator('[data-participant-id="p:A"]').first().click();
  const bobFoot = (await page.locator('[data-participant-id="p:B"]').nth(1).boundingBox())!;
  await dragHandleTo(page, { x: bobFoot.x + bobFoot.width / 2, y: bobFoot.y - 6 });
  const text = page.locator(".inline-edit[aria-label=\"Message text\"]");
  await expect(text).toBeFocused();
  await text.fill("Thanks");
  await text.press("Enter");
  await expect(page.locator(".cm-content")).toContainText("A->>B: Thanks");

  // The new message is selected: make it a reply, then move it up past the receipt.
  const inspector = page.getByRole("complementary", { name: "Message" });
  await inspector.getByRole("combobox", { name: "Arrow" }).selectOption("-->>");
  await expect(page.locator(".cm-content")).toContainText("A-->>B: Thanks");
  await focusDiagram(page);
  await page.keyboard.press("ArrowUp");
  await expect
    .poll(async () => {
      const lines = (await getEditorText(page)).split("\n").map((l) => l.trim());
      return lines.indexOf("A-->>B: Thanks") < lines.indexOf("B-->>-A: Receipt");
    })
    .toBe(true);

  // Drag Carol to the far left: she is declared first. (Escape closes the inspector, which can cover her.)
  await page.keyboard.press("Escape");
  const carol = await getCenter(page.locator('[data-participant-id="p:Carol"]').first());
  const alice = await getCenter(page.locator('[data-participant-id="p:A"]').first());
  await page.mouse.move(carol.x, carol.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(carol.x + ((alice.x - 120 - carol.x) * i) / 10, carol.y + i);
  await page.mouse.up();
  await expect
    .poll(async () => {
      const after = await getEditorText(page);
      return after.indexOf("participant Carol") < after.indexOf("participant A as Alice");
    })
    .toBe(true);

  // Rename Bob in place: every mention changes, and the text survives a reload. Bob is at the
  // top right, where the inspector opens on the first click; the double-click still reaches him.
  await page.keyboard.press("Escape");
  await page.locator('[data-participant-id="p:B"]').first().dblclick();
  const rename = page.locator(".inline-edit[aria-label=\"Participant name\"]");
  await rename.fill("Robert");
  await rename.press("Enter");
  await expect(page.locator(".cm-content")).toContainText("participant B as Robert");
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator('.diagram-canvas [data-participant-id="p:Carol"]').first()).toBeVisible();
  await expect(page.locator(".cm-content")).toContainText("participant B as Robert");
});

test("a state diagram renders and canvas edits are written back to the text", async ({ page }) => {
  await showText(page, STATE);
  await expect(page.locator('.diagram-canvas [data-state-id="Busy"]')).toContainText("Busy");
  await expect(page.locator(".diagram-canvas .uml-transitions [data-transition-id]")).toHaveCount(5);
  await expect(page.locator(".diagram-canvas [data-note-id]")).toContainText("Waits");
  await expect(page.locator(".statusbar")).toContainText("3 states · 5 transitions");

  // From Idle's handle to empty space: a new state with a transition to it.
  await page.locator('[data-state-id="Idle"]').click();
  await dragHandleTo(page, await getEmptySpot(page, 0.85));
  const name = page.locator(".inline-edit[aria-label=\"State name\"]");
  await expect(name).toBeFocused();
  await name.fill("Done");
  await name.press("Enter");
  await expect(page.locator(".cm-content")).toContainText("Idle --> Done");

  // Edit a transition label in place.
  await page.locator("[data-transition-id] text", { hasText: "start" }).dblclick();
  const label = page.locator(".inline-edit[aria-label=\"Transition label\"]");
  await label.fill("begin");
  await label.press("Enter");
  await expect(page.locator(".cm-content")).toContainText("Idle --> Busy : begin");

  // A description in the inspector (Escape closes the transition's inspector, which covers Done).
  await page.keyboard.press("Escape");
  await page.locator('[data-state-id="Done"]').click();
  const inspector = page.getByRole("complementary", { name: "State Done" });
  await inspector.getByRole("textbox", { name: "New description" }).fill("exit / log");
  await inspector.getByRole("button", { name: "Add description" }).click();
  await expect(page.locator(".cm-content")).toContainText("Done : exit / log");

  // Dragging a state does not change the text, and the position is kept.
  await page.keyboard.press("Escape");
  await page.keyboard.press("f");
  const before = await getEditorText(page);
  const start = await getCenter(page.locator('[data-state-id="Working"]'));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(start.x + i * 15, start.y + i * 5);
  await page.mouse.up();
  const end = await getCenter(page.locator('[data-state-id="Working"]'));
  expect(end.x - start.x).toBeGreaterThan(90);
  expect(await getEditorText(page)).toBe(before);
  await page.waitForTimeout(400);
  await page.reload();
  await page.locator('[data-state-id="Working"]').waitFor();
  const reloaded = await getCenter(page.locator('[data-state-id="Working"]'));
  expect(Math.abs(reloaded.x - end.x)).toBeLessThan(2);
  expect(Math.abs(reloaded.y - end.y)).toBeLessThan(2);
});

test("sequence and state diagrams download as SVG and PNG", async ({ page }) => {
  const pick = async (item: string) => {
    await page.getByRole("button", { name: "Download" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: item }).click()]);
    return download;
  };

  await showText(page, SEQUENCE_WITH_RECT);
  const svg = await pick("SVG image");
  expect(svg.suggestedFilename()).toBe("checkout-diagram.svg");
  const svgText = readFileSync((await svg.path())!, "utf8");
  expect(svgText).toContain("<title>UML sequence diagram: Checkout</title>");
  expect(svgText).toContain(">Alice</text>");
  expect(svgText).toContain("fill-opacity: 0.55");
  expect(svgText).not.toContain("var(--");
  expect(svgText).not.toContain("data-");
  const png = await pick("PNG image");
  expect([...readFileSync((await png.path())!).subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);

  await showText(page, STATE);
  const stateSvg = await pick("SVG image");
  expect(stateSvg.suggestedFilename()).toBe("idle-diagram.svg");
  const stateText = readFileSync((await stateSvg.path())!, "utf8");
  expect(stateText).toContain("<title>UML state diagram</title>");
  expect(stateText).toContain(">Working</text>");
  expect(stateText).not.toContain("var(--");
  expect(stateText).not.toContain("data-");
});
