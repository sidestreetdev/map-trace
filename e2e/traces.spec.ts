import { expect, type Page } from "@playwright/test";
import {
  clickMap,
  createTrace,
  drawSquare,
  getMapBox,
  Login,
  logInToList,
  openNewTrace,
  patchOnlyTrace,
  save,
  test,
  traceRow,
} from "./fixtures.ts";

// The expected ranges come from the size of a pixel (see fixtures.ts), with room for Mercator scale change across the
// shape and for geodesic vs. flat math.

test.beforeEach(async ({ page }) => {
  await logInToList(page, Login.User);
});

async function dblclickMap(page: Page, x: number, y: number) {
  const map = await getMapBox(page);
  await page.mouse.dblclick(map.x + x, map.y + y);
}

const number = async (page: Page, testId: string) =>
  Number.parseFloat(((await page.getByTestId(testId).textContent()) ?? "").replace(/,/g, ""));

test("open trace of separate segments shows only a distance", async ({ page }) => {
  await openNewTrace(page, "Fence lines");

  // Path 1: 300 px ≈ 266 m, ended with Enter.
  await clickMap(page, 200, 200);
  await clickMap(page, 500, 200);
  await page.keyboard.press("Enter");
  // Path 2: 200 px ≈ 177.5 m, ended with a double-click on its last point.
  await clickMap(page, 600, 300);
  await dblclickMap(page, 600, 500);

  await expect(page.getByTestId("status")).toHaveText("Open · 2 segments in 2 paths");
  await expect(page.getByTestId("distance")).toHaveText(/ mi$/);
  // ≈ 443.7 m = 0.276 mi
  const miles = await number(page, "distance");
  expect(miles).toBeGreaterThan(0.26);
  expect(miles).toBeLessThan(0.3);
  await expect(page.getByTestId("distance-metric")).toHaveText(/^4\d\d m$/);
  await expect(page.getByTestId("area-box")).toBeHidden();

  await save(page);
});

test("closed trace shows distance and acres", async ({ page }) => {
  await openNewTrace(page, "Pasture");
  await drawSquare(page);

  await expect(page.getByTestId("status")).toHaveText("Closed ring · 4 segments");
  // Perimeter ≈ 710 m = 0.44 mi; area ≈ 31 500 m² = 7.8 ac.
  const miles = await number(page, "distance");
  expect(miles).toBeGreaterThan(0.42);
  expect(miles).toBeLessThan(0.46);
  await expect(page.getByTestId("area-box")).toBeVisible();
  await expect(page.getByTestId("area")).toHaveText(/ ac$/);
  const acres = await number(page, "area");
  expect(acres).toBeGreaterThan(7.5);
  expect(acres).toBeLessThan(8.1);

  await save(page);
});

test("a self-crossing ring is not saved", async ({ page }) => {
  await openNewTrace(page, "Bow tie");
  await clickMap(page, 300, 250);
  await clickMap(page, 500, 450);
  await clickMap(page, 500, 250);
  await clickMap(page, 300, 450);
  await page.locator('[data-testid=vertex][data-path="0"][data-index="0"]').click();

  await expect(page.getByTestId("status")).toHaveText("Ring crosses itself");
  await page.getByTestId("save").click();
  await expect(page.getByTestId("error")).toContainText("Ring crosses itself");

  await page.getByTestId("back").click();
  await page.getByTestId("discard").click();
  await page.reload();
  await expect(page.getByTestId("trace-list")).toContainText("No traces yet");
});

test("reload, open, and edit a saved trace", async ({ page }) => {
  const name = "Field";
  await openNewTrace(page, name);
  await drawSquare(page);
  await save(page);
  const acresBefore = await number(page, "area");

  await page.goto("/");
  await page.reload();
  await page.getByTestId("trace-item").filter({ hasText: name }).click();
  await expect(page.getByTestId("trace-name")).toHaveValue(name);
  await expect(page.getByTestId("vertex")).toHaveCount(4);
  await expect(page.getByTestId("area")).toHaveText(`${acresBefore.toFixed(2)} ac`);

  // Move a corner out: the ring gets bigger.
  const corner = await page.locator('[data-testid=vertex][data-index="2"]').boundingBox();
  if (!corner) throw new Error("corner not found");
  const cx = corner.x + corner.width / 2;
  const cy = corner.y + corner.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 40, cy + 40, { steps: 8 });
  await page.mouse.up();
  const acresMoved = await number(page, "area");
  expect(acresMoved).toBeGreaterThan(acresBefore);

  // Add a point on a segment, then delete a different corner.
  await page.locator('[data-testid=midpoint][data-segment="0"]').click();
  await expect(page.getByTestId("vertex")).toHaveCount(5);
  await page.locator('[data-testid=vertex][data-index="4"]').click({ button: "right" });
  await expect(page.getByTestId("vertex")).toHaveCount(4);
  await expect(page.getByTestId("status")).toHaveText("Closed ring · 4 segments");

  const newName = `${name} (edited)`;
  await page.getByTestId("trace-name").fill(newName);
  const distance = await page.getByTestId("distance").textContent();
  const area = await page.getByTestId("area").textContent();
  expect(area).not.toBe(`${acresBefore.toFixed(2)} ac`);
  await save(page);

  await page.reload();
  await expect(page.getByTestId("trace-name")).toHaveValue(newName);
  await expect(page.getByTestId("distance")).toHaveText(distance ?? "");
  await expect(page.getByTestId("area")).toHaveText(area ?? "");
  await expect(page.getByTestId("vertex")).toHaveCount(4);

  await page.getByTestId("back").click();
  const item = page.getByTestId("trace-item").filter({ hasText: newName });
  await expect(item.getByTestId("trace-item-area")).toHaveText(area ?? "");
  await expect(item).toContainText(distance ?? "");
});

test("a conflict between two tabs keeps the edits until the user discards them", async ({
  page,
  context,
}) => {
  await createTrace(page, "Fence");
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.getByTestId("trace-name")).toHaveValue("Fence");
  await other.getByTestId("trace-name").fill("Fence 2");
  await save(other);
  await page.reload();
  await expect(page.getByTestId("trace-name")).toHaveValue("Fence 2");

  await page.getByTestId("trace-name").fill("From the first tab");
  await save(page);
  await other.getByTestId("trace-name").fill("From the second tab");
  await other.getByTestId("save").click();
  await expect(other.getByTestId("conflict")).toContainText("changed somewhere else");
  await other.getByTestId("conflict-keep").click();
  await expect(other.getByTestId("conflict")).toBeHidden();
  await expect(other.getByTestId("trace-name")).toHaveValue("From the second tab");

  // The version of the open trace stays the same, so a second save finds the conflict again.
  await other.getByTestId("save").click();
  await expect(other.getByTestId("conflict")).toBeVisible();
  await expect(other.getByTestId("notice")).toBeEmpty();
  await expect(other.getByTestId("trace-name")).toHaveValue("From the second tab");

  await other.getByTestId("conflict-discard").click();
  await expect(other.getByTestId("trace-name")).toHaveValue("From the first tab");
  await other.getByTestId("trace-name").fill("From both tabs");
  await save(other);
});

test("the list names a damaged trace, and its owner deletes it after a confirmation", async ({
  page,
  request,
}) => {
  await createTrace(page, "Broken fence");
  await patchOnlyTrace(request, "geometry", "not JSON");
  await page.goto("/");
  await page.reload();
  const damaged = page.getByTestId("damaged-traces");
  await expect(damaged).toContainText("Broken fence");
  await expect(traceRow(page, "Broken fence")).toHaveCount(0);

  await page.getByTestId("damaged-delete").click();
  await page.getByTestId("damaged-cancel").click();
  await expect(damaged).toContainText("Broken fence");
  await page.getByTestId("damaged-delete").click();
  await page.getByTestId("damaged-delete-yes").click();
  await expect(damaged).toBeHidden();
  await page.reload();
  await expect(page.getByTestId("trace-list")).toContainText("No traces yet");
  await expect(damaged).toBeHidden();
});
