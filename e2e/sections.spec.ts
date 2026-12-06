import { expect, type Page, test } from "@playwright/test";

// Tiles stay blocked, as in traces.spec.ts. The test clicks by pixel on the map canvas and reads the panel. At the
// start view one pixel is about 0.8875 m (see traces.spec.ts).
const PREFIX = "[e2e-sections]";

test.afterAll(async ({ request }) => {
  const traces: { id: string; name: string }[] = await (await request.get("/api/traces")).json();
  for (const t of traces.filter((t) => t.name.startsWith(PREFIX))) {
    await request.delete(`/api/traces/${t.id}`);
  }
});

let consoleErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  consoleErrors = [];
  page.on("pageerror", (e) => consoleErrors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/arcgisonline|Failed to load resource/.test(m.text()))
      consoleErrors.push(m.text());
  });
  await page.route(/arcgisonline\.com/, (route) => route.abort());
  await page.goto("/");
  await expect(page.getByTestId("new-trace")).toBeVisible();
});

test.afterEach(() => {
  expect(consoleErrors).toEqual([]);
});

async function clickMap(page: Page, x: number, y: number) {
  const box = await page.locator("#map canvas").boundingBox();
  if (!box) throw new Error("map canvas not found");
  await page.mouse.click(box.x + x, box.y + y);
}

const number = (text: string | null) => Number.parseFloat((text ?? "").replace(/,/g, ""));

/** Draws a 200 px square (about 177.5 m a side) and a divider from the middle of its top edge to the bottom edge. */
async function drawDividedSquare(page: Page, name: string) {
  await page.getByTestId("new-trace").click();
  await page.getByTestId("trace-name").fill(name);
  await clickMap(page, 300, 250);
  await clickMap(page, 500, 250);
  await clickMap(page, 500, 450);
  await clickMap(page, 300, 450);
  await page.locator('[data-testid=vertex][data-path="0"][data-index="0"]').click();
  await page.getByTestId("add-divider").click();
  // A few pixels off the edges: the ends snap onto the ring.
  await clickMap(page, 400, 254);
  await clickMap(page, 400, 446);
}

test("divide a ring, name the sections, save, and see them after a reload", async ({ page }) => {
  const name = `${PREFIX} Farm ${Date.now()}`;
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
  await page.getByTestId("save").click();
  await expect(page.getByTestId("save")).toHaveText("Saved");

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
  const drawnSections = await page.evaluate(() => {
    const map = (window as unknown as { __mapTrace: import("maplibre-gl").Map }).__mapTrace;
    return map
      .queryRenderedFeatures({ layers: ["selection-fill"] })
      .filter((f) => f.properties.kind === "section").length;
  });
  expect(drawnSections).toBeGreaterThan(0);
  await hay.getByTestId("section-select").uncheck();
});

test("deleting a divider asks before the save removes a named section", async ({ page }) => {
  await drawDividedSquare(page, `${PREFIX} Merge ${Date.now()}`);
  await page.getByTestId("section-name").nth(0).fill("North");
  await page.getByTestId("section-name").nth(1).fill("South");
  await page.getByTestId("save").click();
  await expect(page.getByTestId("save")).toHaveText("Saved");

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
