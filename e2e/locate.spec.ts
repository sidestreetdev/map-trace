import { expect, type Page, test } from "@playwright/test";

// Far from the default view, so a map that did not move fails the check.
const HERE = { latitude: 40.015, longitude: -105.27, accuracy: 20 };

test.beforeEach(async ({ page }) => {
  // Tiles never load in these tests, so they pass offline.
  await page.route(/arcgisonline\.com/, (route) => route.abort());
});

const locateButton = (page: Page) => page.locator("button.maplibregl-ctrl-geolocate");

async function open(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("new-trace")).toBeVisible();
}

test("locate button centers the map on the position and starts no trace", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation(HERE);
  const page = await context.newPage();
  await page.route(/arcgisonline\.com/, (route) => route.abort());
  await open(page);
  await page.getByTestId("new-trace").click();
  await expect(locateButton(page)).toBeEnabled();

  await locateButton(page).click();

  // The dot is drawn at the position, so a dot at the canvas center means the map center is the position.
  const dot = page.locator(".maplibregl-user-location-dot");
  await expect(dot).toBeVisible();
  const canvas = await page.locator("#map canvas").boundingBox();
  if (!canvas) throw new Error("map canvas not found");
  // MapLibre flies to the position, so wait for the animation to end.
  await expect
    .poll(
      async () => {
        const d = await dot.boundingBox();
        if (!d) return Number.POSITIVE_INFINITY;
        return Math.hypot(
          d.x + d.width / 2 - (canvas.x + canvas.width / 2),
          d.y + d.height / 2 - (canvas.y + canvas.height / 2),
        );
      },
      { timeout: 15_000 },
    )
    .toBeLessThan(2);

  await expect(page.getByTestId("vertex")).toHaveCount(0);
  await expect(page.getByTestId("status")).toHaveText("Open · 0 segments in 0 paths");
  await expect(page.locator("#toast")).toBeEmpty();
  await context.close();
});

test("denied location disables the button and shows a message", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  // Headless Chromium has no way to answer the permission prompt with "deny": the request just
  // hangs. So the page gets the same error a denied prompt gives: PERMISSION_DENIED (code 1).
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_ok, fail) =>
      fail?.({ code: 1, message: "User denied Geolocation" } as GeolocationPositionError);
  });
  await page.route(/arcgisonline\.com/, (route) => route.abort());
  await open(page);
  await page.getByTestId("new-trace").click();

  await locateButton(page).click();

  await expect(locateButton(page)).toBeDisabled();
  await expect(locateButton(page)).toHaveAttribute("title", "Location not available");
  await expect(page.locator("#toast")).toHaveText(/Location is blocked/);
  await expect(page.getByTestId("vertex")).toHaveCount(0);
  await context.close();
});

test("a browser without geolocation shows the disabled state and a message", async ({ page }) => {
  await page.addInitScript(() => {
    delete (Navigator.prototype as { geolocation?: unknown }).geolocation;
  });
  await open(page);

  await expect(locateButton(page)).toBeDisabled();
  await expect(locateButton(page)).toHaveAttribute("title", "Location not available");
  await expect(page.locator("#toast")).toHaveText(/no location support/);
});

test("clicks on the location dot and inside the accuracy circle add points", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  await context.grantPermissions(["geolocation"]);
  // A wide circle leaves room to click inside it, away from the dot.
  await context.setGeolocation({ ...HERE, accuracy: 500 });
  const page = await context.newPage();
  await page.route(/arcgisonline\.com/, (route) => route.abort());
  await open(page);
  await page.getByTestId("new-trace").click();
  await locateButton(page).click();

  const dot = page.locator(".maplibregl-user-location-dot");
  const circle = page.locator(".maplibregl-user-location-accuracy-circle");
  await expect(dot).toBeVisible();
  const canvas = await page.locator("#map canvas").boundingBox();
  if (!canvas) throw new Error("map canvas not found");
  // MapLibre flies to the position, so wait until the dot reaches the canvas center.
  await expect
    .poll(
      async () => {
        const b = await dot.boundingBox();
        if (!b) return Number.POSITIVE_INFINITY;
        return Math.hypot(
          b.x + b.width / 2 - (canvas.x + canvas.width / 2),
          b.y + b.height / 2 - (canvas.y + canvas.height / 2),
        );
      },
      { timeout: 15_000 },
    )
    .toBeLessThan(2);

  const d = await dot.boundingBox();
  const c = await circle.boundingBox();
  if (!d || !c) throw new Error("location marker not found");
  const dotX = d.x + d.width / 2;
  const dotY = d.y + d.height / 2;
  expect(c.width / 2).toBeGreaterThan(60);

  await page.mouse.click(dotX, dotY);
  await expect(page.getByTestId("vertex")).toHaveCount(1);

  await page.mouse.click(dotX + 40, dotY + 40);
  await expect(page.getByTestId("vertex")).toHaveCount(2);
  await context.close();
});
