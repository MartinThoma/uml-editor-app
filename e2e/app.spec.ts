import { expect, test, type Page } from "@playwright/test";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "./serve-dist.mjs";

const DIST = new URL("../dist/", import.meta.url).pathname;

/** The saved text of the open diagram. */
async function getStoredText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const index = JSON.parse(localStorage.getItem("uml-editor:diagrams:v1") ?? "{}");
    return JSON.parse(localStorage.getItem(`uml-editor:diagram:${index.activeId}`) ?? "{}").text ?? "";
  });
}

async function getEditorText(page: Page): Promise<string> {
  return page.locator(".cm-content").evaluate((el) => (el as HTMLElement & { cmView?: unknown }).innerText.replace(/ /g, " "));
}

async function replaceText(page: Page, text: string): Promise<void> {
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(text);
}

function getClassLocator(page: Page, name: string) {
  return page.locator(`.diagram-canvas [data-class-id="${name}"]`);
}

async function getCenter(page: Page, name: string): Promise<{ x: number; y: number }> {
  const box = (await getClassLocator(page, name).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function waitForServiceWorker(page: Page): Promise<void> {
  await page.waitForFunction(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return !!reg?.active && reg.active.state === "activated";
  });
  // The first page load is not controlled yet; a reload is.
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await getClassLocator(page, "Shape").waitFor();
});

test("the sample diagram renders under the GitHub Pages sub-path", async ({ page }) => {
  for (const name of ["Shape", "Circle", "Rectangle", "Drawable", "Canvas"]) await expect(getClassLocator(page, name)).toBeVisible();
  await expect(page.locator(".diagram-canvas [data-relation-id]")).toHaveCount(4);
  await expect(page.locator(".statusbar")).toContainText("5 classes · 4 relations");
});

test("the help dialog shows shortcuts, the version and the repository link", async ({ page }) => {
  await page.locator(".diagram-canvas").click({ position: { x: 20, y: 300 } });
  await page.keyboard.press("?");
  const dialog = page.getByRole("dialog", { name: "Help" });
  await expect(dialog).toBeVisible();
  const served = JSON.parse(readFileSync(join(DIST, "version.json"), "utf8")).version;
  await expect(dialog.getByTestId("app-version")).toHaveText(served);
  await expect(dialog.getByRole("link", { name: /Source on GitHub/ })).toHaveAttribute("href", "https://github.com/MartinThoma/uml-editor-app");
  await expect(dialog).toContainText("Download the diagram as SVG");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  // The ? button opens it too.
  await page.getByRole("button", { name: "Help, shortcuts and version" }).click();
  await expect(dialog).toBeVisible();
});

test("typing text updates the diagram and an invalid line does not hide the rest", async ({ page }) => {
  await replaceText(page, "classDiagram\n  class Customer {\n    +String name\n  }\n  Customer --> Order\n  oops ???\n");
  await expect(getClassLocator(page, "Customer")).toBeVisible();
  await expect(getClassLocator(page, "Order")).toBeVisible();
  await expect(getClassLocator(page, "Shape")).toHaveCount(0);
  await expect(page.locator(".status-problem")).toContainText("1 error · line 6");
});

test("canvas edits are written back to the text", async ({ page }) => {
  // Double-click empty space: a new class with its name in edit mode.
  await page.locator(".diagram-canvas").dblclick({ position: { x: 120, y: 500 } });
  const nameInput = page.getByRole("textbox", { name: "Class name" }).first();
  await expect(nameInput).toBeFocused();
  await nameInput.fill("Invoice");
  await nameInput.press("Enter");
  await expect(page.locator(".cm-content")).toContainText("class Invoice");
  await expect(getClassLocator(page, "Invoice")).toBeVisible();

  // Add an attribute in the inspector.
  const inspector = page.getByRole("complementary", { name: "Class Invoice" });
  await inspector.getByRole("textbox", { name: "New attribute" }).fill("+Date due");
  await inspector.getByRole("button", { name: "Add attribute" }).click();
  await expect(page.locator(".cm-content")).toContainText("class Invoice {");
  await expect(page.locator(".cm-content")).toContainText("+Date due");

  // Drag the connect handle onto Shape: an association.
  const handle = page.locator("[data-connect-handle] .connect-dot");
  const hb = (await handle.boundingBox())!;
  const target = await getCenter(page, "Canvas");
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(hb.x + ((target.x - hb.x) * i) / 10, hb.y + ((target.y - hb.y) * i) / 10);
  await page.mouse.up();
  await expect(page.locator(".cm-content")).toContainText("Invoice --> Canvas");

  // The new relation is selected: make it a dependency with a label.
  const relation = page.getByRole("complementary", { name: "Relation" });
  await relation.getByRole("combobox", { name: "Relation type" }).selectOption("dependency");
  await expect(page.locator(".cm-content")).toContainText("Invoice ..> Canvas");
  await relation.getByRole("textbox", { name: "Label" }).fill("prints on");
  await relation.getByRole("textbox", { name: "Label" }).press("Enter");
  await expect(page.locator(".cm-content")).toContainText("Invoice ..> Canvas : prints on");

  // Rename Canvas on the canvas: every mention changes.
  await getClassLocator(page, "Canvas").locator('[data-part="title"]').dblclick();
  const rename = page.getByRole("textbox", { name: "Class name" }).first();
  await rename.fill("Board");
  await rename.press("Enter");
  await expect(page.locator(".cm-content")).toContainText("Invoice ..> Board : prints on");
  await expect(page.locator(".cm-content")).toContainText('Board "1" o-- "*" Shape : contains');

  // Delete Invoice with the keyboard; undo brings it back.
  await getClassLocator(page, "Invoice").click();
  await page.keyboard.press("Delete");
  await expect(getClassLocator(page, "Invoice")).toHaveCount(0);
  expect(await getEditorText(page)).not.toContain("Invoice");
  await page.keyboard.press("Control+z");
  await expect(getClassLocator(page, "Invoice")).toBeVisible();
  await expect(page.locator(".cm-content")).toContainText("Invoice ..> Board : prints on");
});

test("keyboard activation of buttons works while a class is selected", async ({ page }) => {
  await getClassLocator(page, "Shape").click();
  const inspector = page.getByRole("complementary", { name: "Class Shape" });
  await inspector.getByRole("button", { name: "Add note" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-content")).toContainText('note for Shape "Note"');
  await expect(page.locator("textarea.inline-edit")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Class name" })).toHaveCount(0);

  await getClassLocator(page, "Shape").click();
  await page.getByRole("radio", { name: "Interface" }).focus();
  const before = await getCenter(page, "Shape");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Backspace");
  expect(await getCenter(page, "Shape")).toEqual(before);
  await expect(getClassLocator(page, "Shape")).toBeVisible();

  await page.getByRole("button", { name: "Help, shortcuts and version" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Help" })).toBeVisible();
});

test("dragging a class moves it without changing the text, and the position is kept", async ({ page }) => {
  const before = await getEditorText(page);
  const start = await getCenter(page, "Circle");
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(start.x + i * 20, start.y + i * 5);
  await page.mouse.up();
  const end = await getCenter(page, "Circle");
  expect(end.x - start.x).toBeGreaterThan(120);
  expect(await getEditorText(page)).toBe(before);
  await page.waitForTimeout(400);
  await page.reload();
  await getClassLocator(page, "Circle").waitFor();
  const reloaded = await getCenter(page, "Circle");
  expect(Math.abs(reloaded.x - end.x)).toBeLessThan(2);
  expect(Math.abs(reloaded.y - end.y)).toBeLessThan(2);
});

test("the diagram downloads as SVG, PNG and Mermaid text", async ({ page }) => {
  const pick = async (item: string) => {
    await page.getByRole("button", { name: "Download" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: item }).click()]);
    return download;
  };

  const svg = await pick("SVG image");
  expect(svg.suggestedFilename()).toBe("shape-diagram.svg");
  const svgText = readFileSync((await svg.path())!, "utf8");
  expect(svgText).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
  expect(svgText).toContain("@font-face");
  expect(svgText).toContain(">Shape</text>");
  expect(svgText).not.toContain("var(--");
  expect(svgText).not.toContain("data-");

  const png = await pick("PNG image");
  expect(png.suggestedFilename()).toBe("shape-diagram.png");
  const pngBytes = readFileSync((await png.path())!);
  expect([...pngBytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  expect(pngBytes.length).toBeGreaterThan(10_000);

  const mmd = await pick("Mermaid text (.mmd)");
  expect(readFileSync((await mmd.path())!, "utf8")).toBe(await getStoredText(page));
});

test("the app works offline after the first visit", async ({ page, context }) => {
  await waitForServiceWorker(page);
  await context.setOffline(true);
  await page.reload();
  await expect(getClassLocator(page, "Shape")).toBeVisible();
  await expect(page.locator(".statusbar")).toContainText("5 classes");
  // Fonts and the export work offline too.
  await page.getByRole("button", { name: "Download" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "SVG image" }).click()]);
  expect(readFileSync((await download.path())!, "utf8")).toContain("@font-face");
  await context.setOffline(false);
});

test("a newer deployed version is detected, downloaded and applied on request", async ({ browser }) => {
  const root = mkdtempSync(join(tmpdir(), "uml-editor-update-"));
  cpSync(DIST, root, { recursive: true });
  const server = await startServer(root, 4175);
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.goto("http://localhost:4175/uml-editor-app/");
    await getClassLocator(page, "Shape").waitFor();
    await waitForServiceWorker(page);
    await replaceText(page, "classDiagram\n  class KeepMe\n");
    await expect(getClassLocator(page, "KeepMe")).toBeVisible();

    // "Deploy" a newer build: same assets, newer version everywhere.
    const oldVersion = JSON.parse(readFileSync(join(root, "version.json"), "utf8")).version as string;
    const newVersion = "29991231T235959Z-update";
    const files = [...readdirSync(root), ...readdirSync(join(root, "assets")).map((f) => `assets/${f}`)];
    for (const file of files.filter((f) => /\.(html|js|json)$/.test(f))) {
      const path = join(root, file);
      writeFileSync(path, readFileSync(path, "utf8").split(oldVersion).join(newVersion));
    }

    await page.getByRole("button", { name: "Help, shortcuts and version" }).click();
    await page.getByRole("button", { name: "Check for updates" }).click();
    await expect(page.getByRole("dialog", { name: "Help" }).getByRole("status")).toContainText("newer version");
    await page.keyboard.press("Escape");
    const update = page.getByRole("button", { name: "Update and reload" });
    await expect(update).toBeVisible({ timeout: 20_000 });
    await update.click();
    await page.waitForFunction((v) => document.querySelector('meta[name="app-version"]')?.getAttribute("content") === v, newVersion);
    await page.getByRole("button", { name: "Help, shortcuts and version" }).click();
    await expect(page.getByTestId("app-version")).toHaveText(newVersion);
    // The diagram survived the update.
    await expect(getClassLocator(page, "KeepMe")).toBeVisible();
  } finally {
    await context.close();
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("on a phone-sized screen, text and diagram are tabs", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const page = await context.newPage();
  await page.goto("./");
  await getClassLocator(page, "Shape").waitFor();
  await expect(page.getByRole("tab", { name: "Diagram" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Text" }).click();
  await expect(page.locator(".cm-content")).toBeVisible();
  await context.close();
});
