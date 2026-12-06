import { expect, type Page, test } from "@playwright/test";

// Tiles stay blocked, as in traces.spec.ts. The test reads the features that MapLibre drew in the selection line
// layer, not pixels, so it does not depend on imagery.
const PREFIX = "[e2e-selection]";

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

test("the totals line follows the selection", async ({ page, request }) => {
  const stamp = Date.now();
  const make = async (name: string, paths: number[][][]) => {
    const res = await request.post("/api/traces", { data: { name: `${PREFIX} ${name} ${stamp}`, paths } });
    expect(res.status()).toBe(201);
    return (await res.json()) as { id: string };
  };
  // The big ring holds the small one, so the covered area is the area of the big ring.
  const big = await make("Farm", [
    [
      [-93.7, 42.0],
      [-93.69, 42.0],
      [-93.69, 42.01],
      [-93.7, 42.01],
      [-93.7, 42.0],
    ],
  ]);
  const small = await make("Field", [
    [
      [-93.696, 42.003],
      [-93.694, 42.003],
      [-93.694, 42.005],
      [-93.696, 42.005],
      [-93.696, 42.003],
    ],
  ]);
  const fence = await make("Fence", [
    [
      [-93.68, 42.0],
      [-93.679, 42.0],
    ],
  ]);

  await page.goto("/");
  const totals = page.getByTestId("selection-totals");
  await expect(row(page, big.id)).toBeVisible();
  await expect(totals).toBeHidden();

  await row(page, big.id).getByTestId("trace-select").check();
  await expect(totals).toHaveText(/^1 selected · [\d.,]+ mi · [\d.,]+ ac$/);

  await row(page, small.id).getByTestId("trace-select").check();
  await expect(totals).toHaveText(/^2 selected · [\d.,]+ mi · [\d.,]+ ac \([\d.,]+ ac summed\)$/);

  // An open trace adds to the count and the distance but not to the acres.
  const before = await totals.textContent();
  await row(page, fence.id).getByTestId("trace-select").check();
  await expect(totals).toHaveText(/^3 selected /);
  expect((await totals.textContent())?.replace(/^3 selected · [\d.,]+ (mi|ft)/, "")).toBe(
    before?.replace(/^2 selected · [\d.,]+ (mi|ft)/, ""),
  );

  await page.reload();
  await expect(totals).toHaveText(/^3 selected /);

  await row(page, big.id).getByTestId("trace-select").uncheck();
  await row(page, small.id).getByTestId("trace-select").uncheck();
  await row(page, fence.id).getByTestId("trace-select").uncheck();
  await expect(totals).toBeHidden();

  // A deleted trace leaves the totals when the list loads again.
  await row(page, small.id).getByTestId("trace-select").check();
  await expect(totals).toHaveText(/^1 selected /);
  await request.delete(`/api/traces/${small.id}`);
  await page.reload();
  await expect(row(page, big.id)).toBeVisible();
  await expect(totals).toBeHidden();
});

test("select all and deselect all", async ({ page, request }) => {
  const stamp = Date.now();
  const make = async (name: string, lng: number) => {
    const paths = [
      [
        [lng, 42.02],
        [lng + 0.002, 42.02],
      ],
    ];
    const res = await request.post("/api/traces", { data: { name: `${PREFIX} ${name} ${stamp}`, paths } });
    expect(res.status()).toBe(201);
    return (await res.json()) as { id: string };
  };
  const a = await make("North fence", -93.66);
  const b = await make("South fence", -93.65);

  // Each test gets a new browser context, so the stored selection starts empty.
  await page.goto("/");
  await expect(row(page, b.id)).toBeVisible();
  const selectAll = page.getByTestId("select-all");
  const deselectAll = page.getByTestId("deselect-all");
  const boxes = page.getByTestId("trace-select");
  await expect(selectAll).toBeEnabled();
  await expect(deselectAll).toBeDisabled();
  expect(await drawn(page)).toEqual([]);

  await row(page, a.id).getByTestId("trace-select").check();
  await expect(selectAll).toBeEnabled();
  await expect(deselectAll).toBeEnabled();

  // Other spec files can leave traces in the database, so compare with the ids that the list shows.
  const listed = (
    await page
      .locator("[data-testid=trace-list] li[data-id]")
      .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.id as string))
  ).sort();
  await selectAll.click();
  await expect(selectAll).toBeDisabled();
  await expect(deselectAll).toBeEnabled();
  for (const box of await boxes.all()) await expect(box).toBeChecked();
  await expect.poll(async () => (await drawn(page)).map((d) => d.id)).toEqual(listed);
  await expect(page.getByTestId("selection-totals")).toHaveText(new RegExp(`^${listed.length} selected `));

  await page.reload();
  await expect(row(page, b.id).getByTestId("trace-select")).toBeChecked();
  await expect(selectAll).toBeDisabled();
  await expect(deselectAll).toBeEnabled();

  await row(page, b.id).getByTestId("trace-select").uncheck();
  await expect(selectAll).toBeEnabled();
  await expect(deselectAll).toBeEnabled();

  await deselectAll.click();
  await expect(deselectAll).toBeDisabled();
  await expect(selectAll).toBeEnabled();
  for (const box of await boxes.all()) await expect(box).not.toBeChecked();
  await expect.poll(() => drawn(page)).toEqual([]);
  await expect(page.getByTestId("selection-totals")).toBeHidden();

  await page.reload();
  await expect(row(page, a.id)).toBeVisible();
  await expect(deselectAll).toBeDisabled();
  await expect(row(page, a.id).getByTestId("trace-select")).not.toBeChecked();
});
