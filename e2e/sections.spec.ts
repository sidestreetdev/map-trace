import { expect, type Page } from "@playwright/test";
import { clickMap, drawDividedSquare, getMapBox, Login, logInToList, save, test } from "./fixtures.ts";

test.beforeEach(async ({ page }) => {
  await logInToList(page, Login.User);
});

const number = (text: string | null) => Number.parseFloat((text ?? "").replace(/,/g, ""));

test("divide a ring, name the sections, save, and see them after a reload", async ({ page }) => {
  const name = "Farm";
  await drawDividedSquare(page, name);

  const rows = page.getByTestId("section");
  await expect(rows).toHaveCount(2);
  const total = number(await page.getByTestId("area").textContent());
  const parts = (await page.getByTestId("section-area").allTextContents()).map(number);
  expect(parts[0]).toBeCloseTo(total / 2, 1);
  expect((parts[0] ?? 0) + (parts[1] ?? 0)).toBeCloseTo(total, 1);
  await expect(page.getByTestId("distance-label")).toHaveText("Total fence");
  await expect(page.getByTestId("section-label")).toHaveCount(2);

  await page.getByTestId("section-name").nth(0).fill("Hay field");
  await page.getByTestId("section-name").nth(1).fill("Pasture");
  await save(page);

  await page.reload();
  await expect(page.getByTestId("section")).toHaveCount(2);
  const names = await page
    .getByTestId("section-name")
    .evaluateAll((inputs) => inputs.map((i) => (i as HTMLInputElement).value).sort());
  expect(names).toEqual(["Hay field", "Pasture"]);
  expect(number(await page.getByTestId("area").textContent())).toBeCloseTo(total, 2);
  // 5 sides of 177.5 m: four on the ring and the divider, so about 887 m.
  const fenceM = number(await page.getByTestId("distance-metric").textContent());
  expect(fenceM).toBeGreaterThan(860);
  expect(fenceM).toBeLessThan(915);

  await page.getByTestId("back").click();
  const traceRow = page.locator("[data-testid=trace-list] li[data-id]", { hasText: name });
  await traceRow.getByTestId("sections-toggle").click();
  const sectionRows = traceRow.getByTestId("section-row");
  await expect(sectionRows).toHaveCount(2);
  const hay = sectionRows.filter({ hasText: "Hay field" });
  await hay.getByTestId("section-select").check();
  await expect(page.getByTestId("selection-totals")).toContainText("1 selected");
  await expect(page.getByTestId("section-label")).toHaveText(["Hay field"]);
  const countDrawnSections = () =>
    page.evaluate(() => {
      const map = (window as unknown as { __mapTrace: import("maplibre-gl").Map }).__mapTrace;
      return map
        .queryRenderedFeatures({ layers: ["selection-fill"] })
        .filter((f) => f.properties.kind === "section").length;
    });
  // The label is there before the map draws the section.
  await expect.poll(countDrawnSections).toBeGreaterThan(0);
  await hay.getByTestId("section-select").uncheck();
});

test("deleting a divider asks before the save removes a named section", async ({ page }) => {
  await drawDividedSquare(page, "Merge");
  await page.getByTestId("section-name").nth(0).fill("North");
  await page.getByTestId("section-name").nth(1).fill("South");
  await save(page);

  await page.locator("[data-testid=vertex][data-line=divider]").first().click();
  await page.getByTestId("delete-divider").click();
  await expect(page.getByTestId("section")).toHaveCount(0);
  await page.getByTestId("save").click();

  const confirm = page.getByTestId("confirm-remove");
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(/"(North|South)"/);
  await page.getByTestId("remove-save").click();
  await expect(page.getByTestId("save")).toHaveText("Saved");

  await page.reload();
  await expect(page.getByTestId("distance-label")).toHaveText("Distance");
  await expect(page.getByTestId("sections-box")).toBeHidden();
});

const labels = (page: Page) => page.getByTestId("section-label");
const labelsToggle = (page: Page) => page.getByTestId("section-labels-toggle");
const dividerPoints = (page: Page) => page.locator("[data-testid=vertex][data-line=divider]");
const sectionNames = (page: Page) =>
  page
    .getByTestId("section-name")
    .evaluateAll((inputs) => inputs.map((i) => (i as HTMLInputElement).value).sort());

async function expectNoVisibleLabel(page: Page) {
  await expect(labels(page).filter({ visible: true })).toHaveCount(0);
}

test("a divider goes through the place of a hidden label, and the names stay", async ({ page }) => {
  await drawDividedSquare(page, "Hidden labels");
  await page.getByTestId("section-name").nth(0).fill("Hay field");
  await page.getByTestId("section-name").nth(1).fill("Pasture");
  const label = await labels(page).filter({ hasText: "Hay field" }).boundingBox();
  if (!label) throw new Error("label not found");
  const labelCenter = { x: label.x + label.width / 2, y: label.y + label.height / 2 };
  const outerEdgeX = labelCenter.x - (await getMapBox(page)).x < 400 ? 304 : 496;

  await page.getByTestId("add-divider").click();
  await clickMap(page, outerEdgeX, 300);
  await expect(dividerPoints(page)).toHaveCount(3);
  await expect(labelsToggle(page)).toHaveAttribute("aria-pressed", "true");
  const areas = await page.getByTestId("section-area").allTextContents();
  await labelsToggle(page).click();
  await expect(labelsToggle(page)).toHaveAttribute("aria-pressed", "false");
  await expectNoVisibleLabel(page);
  await expect(dividerPoints(page)).toHaveCount(3);
  expect(await page.getByTestId("section-area").allTextContents()).toEqual(areas);
  expect(await sectionNames(page)).toEqual(["Hay field", "Pasture"]);

  await page.mouse.click(labelCenter.x, labelCenter.y);
  await expect(dividerPoints(page)).toHaveCount(4);
  await clickMap(page, outerEdgeX, 400);
  await expect(page.getByTestId("section")).toHaveCount(3);
  await expectNoVisibleLabel(page);
  const names = await sectionNames(page);
  expect(names).toEqual(expect.arrayContaining(["Hay field", "Pasture"]));

  await labelsToggle(page).click();
  await expect(labels(page).filter({ visible: true })).toHaveCount(3);
  await labelsToggle(page).click();
  await save(page);
  await page.reload();
  await expect(page.getByTestId("section")).toHaveCount(3);
  expect(await sectionNames(page)).toEqual(names);
});

test("hidden labels stay hidden after edits, in a different trace, and after a reload", async ({ page }) => {
  const name = "Stay hidden";
  await drawDividedSquare(page, name);
  await save(page);
  await labelsToggle(page).click();

  const corner = page.locator('[data-testid=vertex][data-line=path][data-path="0"]').first();
  const box = await corner.boundingBox();
  if (!box) throw new Error("corner not found");
  const areaBefore = await page.getByTestId("area").textContent();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 20, box.y - 20, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId("area")).not.toHaveText(areaBefore ?? "");
  await expect(labels(page)).toHaveCount(2);
  await expectNoVisibleLabel(page);

  const points = page.getByTestId("vertex");
  const pointCount = await points.count();
  await page.locator("[data-testid=midpoint][data-line=path]").first().click();
  await expect(points).toHaveCount(pointCount + 1);
  await expectNoVisibleLabel(page);
  await page.locator('[data-testid=vertex][data-line=path][data-index="1"]').click({ button: "right" });
  await expect(points).toHaveCount(pointCount);
  await expectNoVisibleLabel(page);
  await save(page);

  await page.getByTestId("back").click();
  const row = page.locator("[data-testid=trace-list] li[data-id]", { hasText: name });
  await row.getByTestId("trace-select").check();
  await expect(labels(page)).toHaveCount(2);
  await expectNoVisibleLabel(page);

  // A hidden label has no position, so the test shows the labels for a moment.
  await labelsToggle(page).click();
  const label = await labels(page).first().boundingBox();
  if (!label) throw new Error("label not found");
  await labelsToggle(page).click();
  await page.getByTestId("new-trace").click();
  // The list shows the same labels, so only the name field proves that the editor is open and takes map clicks.
  await expect(page.getByTestId("trace-name")).toBeVisible();
  await expect(labels(page)).toHaveCount(2);
  await expectNoVisibleLabel(page);
  await page.mouse.click(label.x + label.width / 2, label.y + label.height / 2);
  await expect(points).toHaveCount(1);

  await page.getByTestId("back").click();
  await page.getByTestId("discard").click();
  await page.reload();
  await expect(labels(page)).toHaveCount(2);
  await expect(labelsToggle(page)).toHaveAttribute("aria-pressed", "false");
  await expectNoVisibleLabel(page);
  await labelsToggle(page).click();
  await expect(labels(page).filter({ visible: true })).toHaveCount(2);
  await row.getByTestId("trace-select").uncheck();
});
