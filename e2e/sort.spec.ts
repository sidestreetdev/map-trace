import { expect, type Page, test } from "@playwright/test";

// Other specs share the database, so every check looks only at the rows this spec made.
const PREFIX = "[e2e-sort]";

test.afterAll(async ({ request }) => {
  const traces: { id: string; name: string }[] = await (await request.get("/api/traces")).json();
  for (const t of traces.filter((t) => t.name.startsWith(PREFIX))) {
    await request.delete(`/api/traces/${t.id}`);
  }
  const groups: { id: string; name: string }[] = await (await request.get("/api/groups")).json();
  for (const g of groups.filter((g) => g.name.startsWith(PREFIX))) {
    await request.delete(`/api/groups/${g.id}`);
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

const row = (page: Page, id: string) => page.locator(`[data-testid=trace-list] li[data-id="${id}"]`);

async function shownOrder(page: Page, ids: string[]): Promise<string[]> {
  const all = await page
    .locator("[data-testid=trace-list] li[data-id]")
    .evaluateAll((items) => items.map((li) => (li as HTMLElement).dataset.id as string));
  return all.filter((id) => ids.includes(id));
}

test("sort by name, drag a trace in custom order, and keep both after a reload", async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const make = async (word: string) => {
    const res = await request.post("/api/traces", {
      data: {
        name: `${PREFIX} ${stamp} ${word}`,
        paths: [
          [
            [-93.64, 42.031],
            [-93.637, 42.031],
          ],
        ],
      },
    });
    expect(res.status()).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  // Mixed case: a sort by character code puts "Banana" before "apple".
  const apple = await make("apple");
  const banana = await make("Banana");
  const cherry = await make("cherry");
  const ours = [apple, banana, cherry];

  await page.goto("/");
  await expect(row(page, apple)).toBeVisible();
  await row(page, banana).getByTestId("trace-select").check();
  await expect(page.getByTestId("selection-totals")).toContainText("1 selected");

  await page.getByTestId("trace-sort").selectOption("name");
  await expect(page.getByTestId("sort-direction")).toHaveText("↓ Desc");
  await expect.poll(() => shownOrder(page, ours)).toEqual([cherry, banana, apple]);
  await page.getByTestId("sort-direction").click();
  await expect.poll(() => shownOrder(page, ours)).toEqual([apple, banana, cherry]);
  await expect(row(page, banana).getByTestId("trace-select")).toBeChecked();
  await expect(page.getByTestId("selection-totals")).toContainText("1 selected");
  await expect(row(page, apple).getByTestId("trace-drag")).toHaveCount(0);

  // A new trace goes to the top of the custom order, so the newest comes first.
  await page.getByTestId("trace-sort").selectOption("custom");
  await expect(page.getByTestId("sort-direction")).toBeHidden();
  await expect.poll(() => shownOrder(page, ours)).toEqual([cherry, banana, apple]);

  const saved = page.waitForResponse((r) => r.url().endsWith("/api/traces/order") && r.status() === 204);
  await row(page, apple)
    .getByTestId("trace-drag")
    .dragTo(row(page, cherry), { targetPosition: { x: 40, y: 4 } });
  await saved;
  await expect.poll(() => shownOrder(page, ours)).toEqual([apple, cherry, banana]);

  await page.reload();
  await expect(row(page, apple)).toBeVisible();
  await expect(page.getByTestId("trace-sort")).toHaveValue("custom");
  await expect.poll(() => shownOrder(page, ours)).toEqual([apple, cherry, banana]);
  await expect(row(page, banana).getByTestId("trace-select")).toBeChecked();
});

test("move a trace with Alt+ArrowDown on its handle", async ({ page, request }) => {
  const stamp = Date.now();
  const make = async (word: string) => {
    const res = await request.post("/api/traces", {
      data: {
        name: `${PREFIX} ${stamp} ${word}`,
        paths: [
          [
            [-93.64, 42.031],
            [-93.637, 42.031],
          ],
        ],
      },
    });
    return ((await res.json()) as { id: string }).id;
  };
  const lower = await make("lower");
  const upper = await make("upper");
  const ours = [lower, upper];
  await page.addInitScript(() =>
    localStorage.setItem("map-trace.sort", JSON.stringify({ mode: "custom", direction: "desc" })),
  );

  await page.goto("/");
  await expect.poll(() => shownOrder(page, ours)).toEqual([upper, lower]);
  const handle = row(page, upper).getByTestId("trace-drag");
  await handle.focus();
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/traces/order") && r.status() === 204);
  await page.keyboard.press("Alt+ArrowDown");
  await saved;

  await expect.poll(() => shownOrder(page, ours)).toEqual([lower, upper]);
  await expect(row(page, upper).getByTestId("trace-drag")).toBeFocused();
});

test("sort inside a group, and drag an ungrouped trace into a group in custom order", async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const make = async (word: string) => {
    const res = await request.post("/api/traces", {
      data: {
        name: `${PREFIX} ${stamp} ${word}`,
        paths: [
          [
            [-93.64, 42.031],
            [-93.637, 42.031],
          ],
        ],
      },
    });
    expect(res.status()).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  const groupRes = await request.post("/api/groups", { data: { name: `${PREFIX} ${stamp} Group` } });
  expect(groupRes.status()).toBe(201);
  const group = ((await groupRes.json()) as { id: string }).id;
  const alpha = await make("alpha");
  const Beta = await make("Beta");
  const loose = await make("loose");
  for (const id of [alpha, Beta]) {
    expect((await request.patch(`/api/traces/${id}`, { data: { groupId: group } })).status()).toBe(200);
  }
  // An init script runs again on reload. Set the start state only once, so the reload keeps the chosen sort.
  await page.addInitScript((groupId) => {
    if (localStorage.getItem("map-trace.sort")) return;
    localStorage.setItem("map-trace.sort", JSON.stringify({ mode: "name", direction: "asc" }));
    localStorage.setItem("map-trace.groups-open", JSON.stringify([groupId]));
  }, group);
  const groupRow = page.locator(`[data-testid=group][data-group-id="${group}"]`);
  const members = () => shownOrder(page, [alpha, Beta, loose]);

  await page.goto("/");
  await expect(groupRow.locator(`li[data-id="${alpha}"]`)).toBeVisible();
  await expect.poll(members).toEqual([alpha, Beta, loose]);
  await page.getByTestId("sort-direction").click();
  await expect.poll(members).toEqual([Beta, alpha, loose]);

  // Custom: the newest trace comes first in each list. A drop on the upper half of a member row places the trace
  // there and moves it into that group.
  await page.getByTestId("trace-sort").selectOption("custom");
  await expect.poll(members).toEqual([Beta, alpha, loose]);
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/traces/order") && r.status() === 204);
  await row(page, loose)
    .getByTestId("trace-drag")
    .dragTo(row(page, alpha), { targetPosition: { x: 40, y: 4 } });
  await saved;
  await expect(groupRow.locator(`li[data-id="${loose}"]`)).toBeVisible();
  await expect.poll(members).toEqual([Beta, loose, alpha]);

  await page.reload();
  await expect(groupRow.locator(`li[data-id="${loose}"]`)).toBeVisible();
  await expect.poll(members).toEqual([Beta, loose, alpha]);
  const stored: { groupId: string | null } = await (await request.get(`/api/traces/${loose}`)).json();
  expect(stored.groupId).toBe(group);
});
