import { expect, type Locator, type Page, test } from "@playwright/test";

// Tiles stay blocked, as in the other specs. Other specs share the database, so every check filters to the
// traces and groups that this spec made.
const PREFIX = "[e2e-groups]";

test.afterAll(async ({ request }) => {
  const traces: { id: string; name: string }[] = await (await request.get("/api/traces")).json();
  for (const t of traces.filter((t) => t.name.startsWith(PREFIX)))
    await request.delete(`/api/traces/${t.id}`);
  const groups: { id: string; name: string }[] = await (await request.get("/api/groups")).json();
  for (const g of groups.filter((g) => g.name.startsWith(PREFIX)))
    await request.delete(`/api/groups/${g.id}`);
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

/** Ids of the given traces that MapLibre drew in the selection line layer, sorted. */
async function drawnOf(page: Page, ids: string[]): Promise<string[]> {
  const all = await page.evaluate(() => {
    const map = (window as unknown as { __mapTrace: import("maplibre-gl").Map }).__mapTrace;
    return map.queryRenderedFeatures({ layers: ["selection-lines"] }).map((f) => f.properties.id as string);
  });
  return [...new Set(all.filter((id) => ids.includes(id)))].sort();
}

// A drag starts from the name, not the row center, because the center can be on the group menu.
const row = (page: Page, id: string) => page.locator(`[data-testid=trace-list] li[data-id="${id}"]`);

const groupByName = (page: Page, name: string) =>
  page.getByTestId("group").filter({ has: page.getByTestId("group-name").getByText(name, { exact: true }) });

const memberRow = (group: Locator, id: string) =>
  group.getByTestId("group-members").locator(`li[data-id="${id}"]`);

async function makeTrace(page: Page, name: string, lng: number) {
  const res = await page.request.post("/api/traces", {
    data: {
      name: `${PREFIX} ${name}`,
      paths: [
        [
          [lng, 42.03],
          [lng + 0.003, 42.03],
        ],
      ],
    },
  });
  expect(res.status()).toBe(201);
  return (await res.json()) as { id: string };
}

test("create a group, add traces by menu and drag, select part of it, and keep it after a reload", async ({
  page,
}) => {
  const stamp = Date.now();
  const a = await makeTrace(page, `A ${stamp}`, -93.64);
  const b = await makeTrace(page, `B ${stamp}`, -93.613);
  const ids = [a.id, b.id].sort();
  const name = `${PREFIX} Farm ${stamp}`;

  await page.goto("/");
  await expect(row(page, a.id)).toBeVisible();

  await page.getByTestId("new-group").click();
  const input = page.getByTestId("group-name-input");
  await expect(input).toBeFocused();
  await input.fill(name);
  await input.press("Enter");
  const group = groupByName(page, name);
  await expect(group).toBeVisible();
  await expect(group.getByTestId("group-count")).toHaveText("0");

  await row(page, a.id)
    .getByTestId("trace-menu")
    .selectOption({ label: `Move to ${name}` });
  await expect(memberRow(group, a.id)).toBeVisible();

  await row(page, b.id).getByTestId("trace-item").dragTo(group.getByTestId("group-row"));
  await expect(memberRow(group, b.id)).toBeVisible();
  await expect(group.getByTestId("group-count")).toHaveText("2");

  const groupBox = group.getByTestId("group-select");
  await groupBox.check();
  await expect(row(page, a.id).getByTestId("trace-select")).toBeChecked();
  await expect(row(page, b.id).getByTestId("trace-select")).toBeChecked();
  await expect.poll(() => drawnOf(page, ids)).toEqual(ids);

  const toggle = group.getByTestId("group-toggle");
  if ((await toggle.getAttribute("aria-expanded")) === "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(memberRow(group, a.id)).toBeHidden();
  await expect(memberRow(group, b.id)).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(memberRow(group, a.id)).toBeVisible();
  await expect(memberRow(group, b.id)).toBeVisible();

  await row(page, b.id).getByTestId("trace-select").uncheck();
  await expect.poll(() => drawnOf(page, ids)).toEqual([a.id]);
  await expect(groupBox).toHaveJSProperty("indeterminate", true);
  await expect(groupBox).not.toBeChecked();

  await page.reload();
  const reloaded = groupByName(page, name);
  await expect(reloaded).toBeVisible();
  await expect(reloaded.getByTestId("group-count")).toHaveText("2");
  await expect(memberRow(reloaded, a.id).getByTestId("trace-select")).toBeChecked();
  await expect(memberRow(reloaded, b.id).getByTestId("trace-select")).not.toBeChecked();
  await expect(reloaded.getByTestId("group-select")).toHaveJSProperty("indeterminate", true);
  // A reload does not fit the map to the selection, and the map reports only the features in view.
  await page.getByTestId("fit-selection").click();
  await expect.poll(() => drawnOf(page, ids)).toEqual([a.id]);
});

test("rename a group, drag a trace out of it, and delete it without deleting its traces", async ({
  page,
}) => {
  const stamp = Date.now();
  const c = await makeTrace(page, `C ${stamp}`, -93.64);
  const d = await makeTrace(page, `D ${stamp}`, -93.613);
  const res = await page.request.post("/api/groups", { data: { name: `${PREFIX} Old ${stamp}` } });
  expect(res.status()).toBe(201);
  const g = (await res.json()) as { id: string };
  for (const t of [c, d]) {
    expect((await page.request.patch(`/api/traces/${t.id}`, { data: { groupId: g.id } })).status()).toBe(200);
  }

  await page.goto("/");
  const group = page.locator(`[data-testid=group][data-group-id="${g.id}"]`);
  await expect(group).toBeVisible();
  const toggle = group.getByTestId("group-toggle");
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  await expect(memberRow(group, c.id)).toBeVisible();

  const newName = `${PREFIX} New ${stamp}`;
  await group.getByTestId("group-menu").selectOption("rename");
  const input = group.getByTestId("group-name-input");
  await input.fill(newName);
  await input.press("Enter");
  await expect(group.getByTestId("group-name")).toHaveText(newName);

  const ungrouped = page.getByTestId("ungrouped");
  // The heading is part of the ungrouped drop area and stays near the groups, while the end of a long list can
  // be out of view.
  await row(page, c.id).getByTestId("trace-item").dragTo(page.getByTestId("ungrouped-heading"));
  await expect(ungrouped.locator(`li[data-id="${c.id}"]`)).toBeVisible();
  await expect(memberRow(group, c.id)).toHaveCount(0);
  await expect(group.getByTestId("group-count")).toHaveText("1");

  await group.getByTestId("group-menu").selectOption("delete");
  await group.getByTestId("group-delete-yes").click();
  await expect(group).toHaveCount(0);
  await expect(ungrouped.locator(`li[data-id="${d.id}"]`)).toBeVisible();

  await page.reload();
  await expect(page.locator(`[data-testid=group][data-group-id="${g.id}"]`)).toHaveCount(0);
  await expect(page.getByTestId("ungrouped").locator(`li[data-id="${c.id}"]`)).toBeVisible();
  await expect(page.getByTestId("ungrouped").locator(`li[data-id="${d.id}"]`)).toBeVisible();
  const groups: { name: string }[] = await (await page.request.get("/api/groups")).json();
  expect(groups.map((x) => x.name)).not.toContain(newName);
});

test("a long group name does not widen the row menus", async ({ page }) => {
  const stamp = Date.now();
  const trace = await makeTrace(page, `Menu ${stamp}`, -93.64);
  const name = `${PREFIX} Fences to repair before the spring calving season starts ${stamp}`;
  expect((await page.request.post("/api/groups", { data: { name } })).status()).toBe(201);

  await page.goto("/");
  const traceMenu = row(page, trace.id).getByTestId("trace-menu");
  await expect(traceMenu.getByRole("option", { name: `Move to ${name}` })).toBeAttached();
  const traceMenuBox = await traceMenu.boundingBox();
  const groupMenuBox = await groupByName(page, name).getByTestId("group-menu").boundingBox();

  expect(traceMenuBox?.width).toBe(groupMenuBox?.width);
  expect(traceMenuBox?.width).toBeGreaterThanOrEqual(24);
  expect(traceMenuBox?.width).toBeLessThanOrEqual(44);
});
