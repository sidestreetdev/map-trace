import { expect, type Locator, type Page } from "@playwright/test";
import { getMapBox, Login, logInToList, test } from "./fixtures.ts";

// Far from the default view, so a map that did not move fails the check.
const HERE = { latitude: 40.015, longitude: -105.27, accuracy: 20 };

// MapLibre then jumps to the position. Its flight takes about 8 seconds.
test.use({ contextOptions: { reducedMotion: "reduce" } });

const locateButton = (page: Page) => page.locator("button.maplibregl-ctrl-geolocate");

/** Waits until the map shows the location dot at its center, so the map center is the position. */
async function expectDotAtCenter(page: Page): Promise<Locator> {
  const dot = page.locator(".maplibregl-user-location-dot");
  await expect(dot).toBeVisible();
  const map = await getMapBox(page);
  await expect
    .poll(async () => {
      const box = await dot.boundingBox();
      if (!box) return Number.POSITIVE_INFINITY;
      return Math.hypot(
        box.x + box.width / 2 - (map.x + map.width / 2),
        box.y + box.height / 2 - (map.y + map.height / 2),
      );
    })
    .toBeLessThan(2);
  return dot;
}

test.describe("with a known position", () => {
  test.use({ permissions: ["geolocation"], geolocation: HERE });

  test("locate button centers the map on the position and starts no trace", async ({ page }) => {
    await logInToList(page, Login.User);
    await page.getByTestId("new-trace").click();
    await expect(locateButton(page)).toBeEnabled();

    await locateButton(page).click();

    await expectDotAtCenter(page);
    await expect(page.getByTestId("vertex")).toHaveCount(0);
    await expect(page.getByTestId("status")).toHaveText("Open · 0 segments in 0 paths");
    await expect(page.locator("#toast")).toBeEmpty();
  });
});

test.describe("with an inaccurate position", () => {
  // A wide circle leaves room to click inside it, away from the dot.
  test.use({ permissions: ["geolocation"], geolocation: { ...HERE, accuracy: 500 } });

  test("clicks on the location dot and inside the accuracy circle add points", async ({ page }) => {
    await logInToList(page, Login.User);
    await page.getByTestId("new-trace").click();
    await locateButton(page).click();

    const d = await (await expectDotAtCenter(page)).boundingBox();
    const c = await page.locator(".maplibregl-user-location-accuracy-circle").boundingBox();
    if (!d || !c) throw new Error("location marker not found");
    const dotX = d.x + d.width / 2;
    const dotY = d.y + d.height / 2;
    expect(c.width / 2).toBeGreaterThan(60);

    await page.mouse.click(dotX, dotY);
    await expect(page.getByTestId("vertex")).toHaveCount(1);

    await page.mouse.click(dotX + 40, dotY + 40);
    await expect(page.getByTestId("vertex")).toHaveCount(2);
  });
});

test("denied location disables the button and shows a message", async ({ page }) => {
  // Headless Chromium has no way to answer the permission prompt with "deny": the request just
  // hangs. So the page gets the same error a denied prompt gives: PERMISSION_DENIED (code 1).
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_ok, fail) =>
      fail?.({ code: 1, message: "User denied Geolocation" } as GeolocationPositionError);
  });
  await logInToList(page, Login.User);
  await page.getByTestId("new-trace").click();

  await locateButton(page).click();

  await expect(locateButton(page)).toBeDisabled();
  await expect(locateButton(page)).toHaveAttribute("title", "Location not available");
  await expect(page.locator("#toast")).toHaveText(/Location is blocked/);
  await expect(page.getByTestId("vertex")).toHaveCount(0);
});

test("a browser without geolocation shows the disabled state and a message", async ({ page }) => {
  await page.addInitScript(() => {
    delete (Navigator.prototype as { geolocation?: unknown }).geolocation;
  });
  await logInToList(page, Login.User);

  await expect(locateButton(page)).toBeDisabled();
  await expect(locateButton(page)).toHaveAttribute("title", "Location not available");
  await expect(page.locator("#toast")).toHaveText(/no location support/);
});
