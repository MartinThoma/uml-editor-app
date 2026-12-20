import { expect, test, type Page } from "@playwright/test";

async function replaceText(page: Page, text: string): Promise<void> {
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(text);
}

function getClassLocator(page: Page, name: string) {
  return page.locator(`.diagram-canvas [data-class-id="${name}"]`);
}

async function openList(page: Page) {
  await page.getByRole("button", { name: /^Diagrams:/ }).click();
  return page.getByRole("dialog", { name: "Saved diagrams" });
}

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await getClassLocator(page, "Shape").waitFor();
});

test("several diagrams are saved, switched between and kept across a reload", async ({ page }) => {
  await replaceText(page, "classDiagram\n  class First\n");
  await expect(getClassLocator(page, "First")).toBeVisible();

  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /Class diagram/ }).click();
  // Switch away right after typing, before the autosave runs: each text stays with its diagram.
  await replaceText(page, "classDiagram\n  class Second\n");
  let list = await openList(page);
  await list.getByRole("button", { name: /^First/ }).click();
  await expect(getClassLocator(page, "First")).toBeVisible();
  await expect(page.getByRole("button", { name: "Diagrams: First" })).toBeVisible();

  list = await openList(page);
  await expect(list.locator(".diagram-name")).toHaveText(["Second", "First"]);
  await list.getByRole("button", { name: /^Second/ }).click();
  await expect(getClassLocator(page, "Second")).toBeVisible();
  await expect(getClassLocator(page, "First")).toHaveCount(0);

  // The open diagram is the one shown after a reload; the other is still in the list.
  await page.reload();
  await expect(getClassLocator(page, "Second")).toBeVisible();
  list = await openList(page);
  await list.getByRole("button", { name: /^First/ }).click();
  await expect(getClassLocator(page, "First")).toBeVisible();
});

test("a diagram can be renamed, and deleting asks first", async ({ page }) => {
  let list = await openList(page);
  await list.getByRole("button", { name: "Rename Shape" }).click();
  const field = list.getByRole("textbox", { name: "Diagram name" });
  await expect(field).toBeFocused();
  await field.fill("Geometry");
  await field.press("Enter");
  await expect(list.locator(".diagram-name")).toHaveText(["Geometry"]);
  // A name typed and left by clicking outside the list is kept as well.
  await list.getByRole("button", { name: "Rename Geometry" }).click();
  await list.getByRole("textbox", { name: "Diagram name" }).fill("Shapes");
  await page.locator(".cm-content").click();
  await expect(list).toBeHidden();
  await expect(page.getByRole("button", { name: "Diagrams: Shapes" })).toBeVisible();
  list = await openList(page);
  await list.getByRole("button", { name: "Rename Shapes" }).click();
  await list.getByRole("textbox", { name: "Diagram name" }).fill("Geometry");
  await list.getByRole("textbox", { name: "Diagram name" }).press("Enter");
  // A chosen name no longer follows the content.
  await page.keyboard.press("Escape");
  await replaceText(page, "classDiagram\n  class Point\n");
  await expect(page.getByRole("button", { name: "Diagrams: Geometry" })).toBeVisible();

  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /Sequence diagram/ }).click();
  list = await openList(page);
  await expect(list.locator(".diagram-name")).toHaveText(["Online order", "Geometry"]);

  // Dismissing the question keeps the diagram.
  page.once("dialog", (dialog) => void dialog.dismiss());
  await list.getByRole("button", { name: "Delete Geometry" }).click();
  await expect(list.locator(".diagram-name")).toHaveText(["Online order", "Geometry"]);

  // Deleting the open diagram opens the newest other one.
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain('Delete "Online order"?');
    void dialog.accept();
  });
  await list.getByRole("button", { name: "Delete Online order" }).click();
  await expect(getClassLocator(page, "Point")).toBeVisible();
  await expect(list.locator(".diagram-name")).toHaveText(["Geometry"]);

  // Deleting the last one leaves an empty class diagram.
  page.once("dialog", (dialog) => void dialog.accept());
  await list.getByRole("button", { name: "Delete Geometry" }).click();
  await expect(page.locator(".canvas-empty")).toContainText("add a class");
  await page.reload();
  await expect(page.locator(".canvas-empty")).toContainText("add a class");
});

test("an opened file becomes a new diagram named after the file", async ({ page }) => {
  await page.locator('input[type="file"]').setInputFiles({
    name: "orders.mmd",
    mimeType: "text/plain",
    buffer: Buffer.from("classDiagram\n  class Order\n"),
  });
  await expect(getClassLocator(page, "Order")).toBeVisible();
  const list = await openList(page);
  await expect(list.locator(".diagram-name")).toHaveText(["orders", "Shape"]);
});

test("the single diagram of older versions is moved into the list", async ({ page }) => {
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem("uml-editor:doc:v1", JSON.stringify({ text: "classDiagram\n  class KeepMe\n", positions: { KeepMe: { x: 300, y: 200 } } }));
  });
  await page.reload();
  await expect(getClassLocator(page, "KeepMe")).toBeVisible();
  await expect(page.getByRole("button", { name: "Diagrams: KeepMe" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("uml-editor:doc:v1"))).toBeNull();
});
