import { expect, test } from "@playwright/test";

// Tiles stay blocked, as in traces.spec.ts. The overlay layers show up as
// requests for Esri reference tiles, so the test counts those requests: a
// hidden layer requests no tiles.
const OVERLAY_TILES = /arcgisonline\.com\/ArcGIS\/rest\/services\/Reference\//;

test("overlay toggle turns the layers off and on, and the choice survives a reload", async ({ page }) => {
  let overlayRequests = 0;
  await page.route(/arcgisonline\.com/, (route) => route.abort());
  // A later route takes priority over an earlier one.
  await page.route(OVERLAY_TILES, (route) => {
    overlayRequests++;
    return route.abort();
  });
  const toggle = page.getByTestId("overlay-toggle");
  const mapLoaded = async () => {
    await expect(page.getByTestId("new-trace")).toBeVisible();
    await page.waitForLoadState("networkidle");
  };

  await page.goto("/");
  await mapLoaded();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(overlayRequests).toBeGreaterThan(0);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  overlayRequests = 0;
  await page.reload();
  await mapLoaded();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(overlayRequests).toBe(0);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await mapLoaded();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(overlayRequests).toBeGreaterThan(0);
});
