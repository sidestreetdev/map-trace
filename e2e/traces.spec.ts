import { expect, type Page, test } from "@playwright/test";

// The tests never wait for satellite tiles: they block them, click by pixel on
// the map canvas, and read the numbers in the side panel. That keeps them
// working offline and when tiles are slow.
//
// The app opens at zoom 16 near 42.03°N. MapLibre uses 512 px tiles, so one
// pixel is 40075016.686 · cos(42.03°) / (512 · 2^16) ≈ 0.8875 m. The expected
// ranges below come from that number, with room for Mercator scale change
// across the shape and for geodesic vs. flat math.

// Every trace a test makes starts with this, so cleanup removes only test data. Each spec file has its own prefix:
// files run in parallel, and a shared prefix lets one file delete the traces of another while its test runs.
const PREFIX = "[e2e-traces]";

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
    // Blocked tiles log fetch errors on purpose; anything else is a bug.
    if (m.type() === "error" && !/arcgisonline|Failed to load resource/.test(m.text()))
      consoleErrors.push(m.text());
  });
  await page.route(/arcgisonline\.com/, (route) => route.abort());
  await page.goto("/");
  await expect(page.getByTestId("new-trace")).toBeVisible();
});

test.afterEach(() => {
  // A broken MapLibre worker, for example, draws no lines but logs an error here.
  expect(consoleErrors).toEqual([]);
});

async function canvasOrigin(page: Page) {
  const box = await page.locator("#map canvas").boundingBox();
  if (!box) throw new Error("map canvas not found");
  return box;
}

async function clickMap(page: Page, x: number, y: number) {
  const o = await canvasOrigin(page);
  await page.mouse.click(o.x + x, o.y + y);
}

async function dblclickMap(page: Page, x: number, y: number) {
  const o = await canvasOrigin(page);
  await page.mouse.dblclick(o.x + x, o.y + y);
}

const number = async (page: Page, testId: string) =>
  Number.parseFloat(((await page.getByTestId(testId).textContent()) ?? "").replace(/,/g, ""));

async function newTrace(page: Page, name: string) {
  await page.getByTestId("new-trace").click();
  await page.getByTestId("trace-name").fill(name);
}

async function drawSquare(page: Page) {
  // 200 px ≈ 177.5 m per side.
  await clickMap(page, 300, 250);
  await clickMap(page, 500, 250);
  await clickMap(page, 500, 450);
  await clickMap(page, 300, 450);
  await page.locator('[data-testid=vertex][data-path="0"][data-index="0"]').click();
}

test("open trace of separate segments shows only a distance", async ({ page }) => {
  await newTrace(page, `${PREFIX} Fence lines ${Date.now()}`);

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

  await page.getByTestId("save").click();
  await expect(page.getByTestId("save")).toHaveText("Saved");
});

test("closed trace shows distance and acres", async ({ page }) => {
  await newTrace(page, `${PREFIX} Pasture ${Date.now()}`);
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

  await page.getByTestId("save").click();
  await expect(page.getByTestId("save")).toHaveText("Saved");
});

test("a self-crossing ring is blocked before it reaches the API", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/traces") && r.method() !== "GET") writes.push(r.method());
  });
  await newTrace(page, `${PREFIX} Bow tie ${Date.now()}`);
  await clickMap(page, 300, 250);
  await clickMap(page, 500, 450);
  await clickMap(page, 500, 250);
  await clickMap(page, 300, 450);
  await page.locator('[data-testid=vertex][data-path="0"][data-index="0"]').click();

  await expect(page.getByTestId("status")).toHaveText("Ring crosses itself");
  await page.getByTestId("save").click();
  await expect(page.getByTestId("error")).toContainText("Ring crosses itself");
  expect(writes).toEqual([]);
});

test("reload, open, and edit a saved trace", async ({ page }) => {
  const name = `${PREFIX} Field ${Date.now()}`;
  await newTrace(page, name);
  await drawSquare(page);
  await page.getByTestId("save").click();
  await expect(page.getByTestId("save")).toHaveText("Saved");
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
  await page.getByTestId("save").click();
  await expect(page.getByTestId("save")).toHaveText("Saved");

  await page.reload();
  await expect(page.getByTestId("trace-name")).toHaveValue(newName);
  await expect(page.getByTestId("distance")).toHaveText(distance ?? "");
  await expect(page.getByTestId("area")).toHaveText(area ?? "");
  await expect(page.getByTestId("vertex")).toHaveCount(4);

  await page.getByTestId("back").click();
  const item = page.getByTestId("trace-item").filter({ hasText: newName });
  await expect(item.getByTestId("trace-item-area")).toHaveText(area ?? "");
});
