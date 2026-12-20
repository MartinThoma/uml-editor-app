import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const GANTT = `gantt
  title Release
  dateFormat YYYY-MM-DD
  section Build
  Code :code, 2024-01-01, 5d
  Test :after code, 3d
  section Ship
  Deploy :2024-01-12, 2d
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

async function focusDiagram(page: Page): Promise<void> {
  await page.keyboard.press("Alt+2");
  await expect(page.locator(".diagram-canvas")).toBeFocused();
}

/** Press at a point and move by `dx`, `dy` in small steps. */
async function dragBy(page: Page, from: { x: number; y: number }, dx: number, dy = 0): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + (dx * i) / 10, from.y + (dy * i) / 10);
  await page.mouse.up();
}

/** The drawn bar of a task (its first rect). */
function getBar(page: Page, key: string): Locator {
  return page.locator(`.diagram-canvas [data-task-id="${key}"] > rect`).first();
}

/** Pixels per day on screen, from a bar of known length. */
async function measureDay(page: Page, key: string, days: number): Promise<number> {
  return (await getBar(page, key).boundingBox())!.width / days;
}

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('.diagram-canvas [data-class-id="Shape"]').waitFor();
});

test("New starts a Gantt chart from an example, and the help shows its syntax", async ({ page }) => {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /Gantt chart/ }).click();
  await expect(page.locator(".cm-content")).toContainText("title Website relaunch");
  await expect(page.locator(".diagram-canvas [data-task-id]")).toHaveCount(8);
  await expect(page.locator(".diagram-canvas [data-section-id]")).toHaveCount(3);
  await expect(page.locator(".statusbar")).toContainText("8 tasks · 3 sections");
  await page.getByRole("button", { name: /^Diagrams:/ }).click();
  await expect(page.getByRole("dialog", { name: "Saved diagrams" }).locator(".diagram-row.is-active")).toContainText("Gantt chart");
  await page.keyboard.press("Escape");

  await focusDiagram(page);
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Help" });
  await expect(help.getByRole("link", { name: "Mermaid Gantt chart" })).toBeVisible();
  await expect(help).toContainText("Drag the right end of a bar");
});

test("Gantt canvas edits are written back to the text", async ({ page }) => {
  await showText(page, GANTT);
  await expect(page.locator(".statusbar")).toContainText("3 tasks · 2 sections");

  // Drag Deploy two days later.
  let day = await measureDay(page, "t2", 2);
  let bar = (await getBar(page, "t2").boundingBox())!;
  await dragBy(page, { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 }, day * 2);
  await expect(page.locator(".cm-content")).toContainText("Deploy :2024-01-14, 2d");

  // Drag the end of Code two days later: the duration grows (the chart's scale changed, so measure again).
  await page.keyboard.press("f");
  day = await measureDay(page, "t0", 5);
  bar = (await getBar(page, "t0").boundingBox())!;
  await dragBy(page, { x: bar.x + bar.width - 2, y: bar.y + bar.height / 2 }, day * 2);
  await expect(page.locator(".cm-content")).toContainText("Code :code, 2024-01-01, 7d");

  // From Deploy's handle onto Test: Test starts after Deploy, which gets an id.
  await page.locator('[data-task-id="t2"]').click();
  const handle = (await page.locator("[data-connect-handle] .connect-dot").boundingBox())!;
  const testBar = (await getBar(page, "t1").boundingBox())!;
  await dragBy(page, { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, testBar.x + testBar.width / 2 - handle.x - handle.width / 2, testBar.y + testBar.height / 2 - handle.y - handle.height / 2);
  await expect(page.locator(".cm-content")).toContainText("Test :after deploy, 3d");
  await expect(page.locator(".cm-content")).toContainText("Deploy :deploy, 2024-01-14, 2d");

  // Rename a task in place.
  await page.keyboard.press("Escape");
  await page.locator('[data-task-id="t0"] text').dblclick();
  const name = page.locator('.inline-edit[aria-label="Task name"]');
  await expect(name).toBeFocused();
  await name.fill("Implement");
  await name.press("Enter");
  await expect(page.locator(".cm-content")).toContainText("Implement :code, 2024-01-01, 7d");

  // The arrow keys move the selected task by a day, and up past the section line.
  await page.locator('[data-task-id="t2"]').click();
  await focusDiagram(page);
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".cm-content")).toContainText("Deploy :deploy, 2024-01-15, 2d");
  await page.keyboard.press("ArrowUp");
  await expect
    .poll(async () => {
      const lines = (await getEditorText(page)).split("\n").map((l) => l.trim());
      return lines.indexOf("Deploy :deploy, 2024-01-15, 2d") < lines.indexOf("section Ship");
    })
    .toBe(true);

  // Double-click empty space below the rows: a new task, its name in edit mode.
  await page.keyboard.press("Escape");
  const rows = (await page.locator(".diagram-canvas .gantt-bands").boundingBox())!;
  await page.mouse.dblclick(rows.x + rows.width / 3, rows.y + rows.height + 60);
  const added = page.locator('.inline-edit[aria-label="Task name"]');
  await expect(added).toBeFocused();
  await added.fill("Docs");
  await added.press("Enter");
  await expect(page.locator(".cm-content")).toContainText(/Docs :2024-01-\d\d, 3d/);

  // Delete the selected task; the text survives a reload.
  await page.locator(".diagram-canvas [data-task-id] text", { hasText: "Docs" }).click();
  await focusDiagram(page);
  await page.keyboard.press("Delete");
  await expect(page.locator(".cm-content")).not.toContainText("Docs");
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator(".cm-content")).toContainText("Implement :code, 2024-01-01, 7d");
});

test("a Gantt chart downloads as SVG and PNG", async ({ page }) => {
  const pick = async (item: string) => {
    await page.getByRole("button", { name: "Download" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: item }).click()]);
    return download;
  };
  await showText(page, GANTT.replace("  dateFormat", "  excludes weekends\n  dateFormat").replace("Deploy :", "Deploy :crit, done, "));
  const svg = await pick("SVG image");
  expect(svg.suggestedFilename()).toBe("release-diagram.svg");
  const svgText = readFileSync((await svg.path())!, "utf8");
  expect(svgText).toContain("<title>Gantt chart: Release</title>");
  expect(svgText).toContain(">Code</text>");
  expect(svgText).toContain(">2024-01-01</text>");
  expect(svgText).not.toContain("var(--");
  expect(svgText).not.toContain("data-");
  const png = await pick("PNG image");
  expect([...readFileSync((await png.path())!).subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
});
