import { expect, test } from "@playwright/test";
import {
  checkFailedSectionColor,
  checkSectionColorStays,
  checkSectionFollowsTraceColor,
} from "./section-color-steps.ts";

const PREFIX = "[e2e-section-colors]";

test.beforeEach(async ({ page }) => {
  await page.route(/arcgisonline\.com/, (route) => route.abort());
  await page.goto("/");
  await expect(page.getByTestId("new-trace")).toBeVisible();
});

test.afterEach(async ({ request }) => {
  const traces: { id: string; name: string }[] = await (await request.get("/api/traces")).json();
  for (const t of traces.filter((t) => t.name.startsWith(PREFIX))) {
    await request.delete(`/api/traces/${t.id}`);
  }
});

test("a section color shows on the map and stays after an editor save and a reload", async ({ page }) => {
  await checkSectionColorStays(page, `${PREFIX} Stay`);
});

test("a section without its own color follows the trace color", async ({ page }) => {
  await checkSectionFollowsTraceColor(page, `${PREFIX} Follow`);
});

test("a failed save shows an error and the old color", async ({ page }) => {
  await checkFailedSectionColor(page, `${PREFIX} Fail`, () =>
    page.route(/\/api\/traces\/.*\/sections\//, (route) => route.abort()),
  );
});
