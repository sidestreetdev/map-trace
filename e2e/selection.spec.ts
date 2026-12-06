import { expect, type Page, test } from "@playwright/test";

// Tiles stay blocked, as in traces.spec.ts. The test reads the features that MapLibre drew in the selection line
// layer, not pixels, so it does not depend on imagery.
const PREFIX = "[e2e]";

interface Drawn {
  id: string;
  color: string;
}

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
});

test.afterEach(() => {
  expect(consoleErrors).toEqual([]);
});

/** One entry per trace drawn in the selection layer, sorted by id. */
async function drawn(page: Page): Promise<Drawn[]> {
  return page.evaluate(() => {
    const map = (window as unknown as { __mapTrace: import("maplibre-gl").Map }).__mapTrace;
    const byId = new Map<string, string>();
    for (const f of map.queryRenderedFeatures({ layers: ["selection-lines"] })) {
      byId.set(f.properties.id as string, f.properties.color as string);
    }
    return [...byId].map(([id, color]) => ({ id, color })).sort((a, b) => a.id.localeCompare(b.id));
  });
}

const row = (page: Page, id: string) => page.locator(`[data-testid=trace-list] li[data-id="${id}"]`);

test("select two traces, change a color, and unselect one", async ({ page, request }) => {
  const stamp = Date.now();
  // Two traces about 500 m apart, east and west of the default view, so the fit has to move the map.
  const make = async (name: string, paths: number[][][]) => {
    const res = await request.post("/api/traces", { data: { name: `${PREFIX} ${name} ${stamp}`, paths } });
    expect(res.status()).toBe(201);
    return (await res.json()) as { id: string; color: string };
  };
  const a = await make("Fence", [
    [
      [-93.64, 42.031],
      [-93.637, 42.031],
    ],
  ]);
  const b = await make("Field", [
    [
      [-93.613, 42.028],
      [-93.61, 42.028],
      [-93.611, 42.03],
      [-93.613, 42.028],
    ],
  ]);
  expect(a.color).toMatch(/^#[0-9a-f]{6}$/);
  expect(b.color).toMatch(/^#[0-9a-f]{6}$/);

  await page.goto("/");
  await expect(row(page, a.id)).toBeVisible();
  await expect(page.getByTestId("fit-selection")).toBeDisabled();
  expect(await drawn(page)).toEqual([]);

  await row(page, a.id).getByTestId("trace-select").check();
  await row(page, b.id).getByTestId("trace-select").check();
  const both = [
    { id: a.id, color: a.color },
    { id: b.id, color: b.color },
  ].sort((x, y) => x.id.localeCompare(y.id));
  await expect.poll(() => drawn(page)).toEqual(both);
  await expect(row(page, a.id).getByTestId("trace-color")).toHaveValue(a.color);

  // Fill sets the value and fires input and change, as closing the picker does.
  const NEW_COLOR = "#0a7f3c";
  await row(page, a.id).getByTestId("trace-color").fill(NEW_COLOR);
  await expect.poll(() => drawn(page)).toContainEqual({ id: a.id, color: NEW_COLOR });
  await expect
    .poll(async () => (await (await request.get(`/api/traces/${a.id}`)).json()).color)
    .toBe(NEW_COLOR);

  await page.reload();
  await expect(row(page, a.id).getByTestId("trace-color")).toHaveValue(NEW_COLOR);
  await expect(row(page, a.id).getByTestId("trace-select")).toBeChecked();
  await page.getByTestId("fit-selection").click();
  await expect.poll(() => drawn(page)).toContainEqual({ id: a.id, color: NEW_COLOR });

  // The editor shows the open trace in its color and leaves it out of the selection layer.
  await row(page, b.id).getByTestId("trace-item").click();
  await expect(page.getByTestId("back")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const map = (window as unknown as { __mapTrace: import("maplibre-gl").Map }).__mapTrace;
        return map.getPaintProperty("lines", "line-color");
      }),
    )
    .toBe(b.color);
  await expect.poll(async () => (await drawn(page)).map((d) => d.id)).not.toContain(b.id);
  await page.getByTestId("back").click();
  await expect(row(page, a.id).getByTestId("trace-select")).toBeChecked();
  await expect(row(page, b.id).getByTestId("trace-select")).toBeChecked();
  await page.getByTestId("fit-selection").click();
  await expect.poll(async () => (await drawn(page)).length).toBe(2);

  await row(page, a.id).getByTestId("trace-select").uncheck();
  await expect.poll(() => drawn(page)).toEqual([{ id: b.id, color: b.color }]);
});
