import { expect, type Locator, type Page } from "@playwright/test";
import {
  backupGroup,
  backupTrace,
  drawnSelection,
  importTraces,
  Login,
  logInToList,
  traceRowById as row,
  test,
  testId,
} from "./fixtures.ts";

const GROUP_ID = testId(100);

test.beforeEach(async ({ page }) => {
  await logInToList(page, Login.User);
});

const drawnIds = async (page: Page) => Object.keys(await drawnSelection(page)).sort();

const groupByName = (page: Page, name: string) =>
  page.getByTestId("group").filter({ has: page.getByTestId("group-name").getByText(name, { exact: true }) });

const memberRow = (group: Locator, id: string) =>
  group.getByTestId("group-members").locator(`li[data-id="${id}"]`);

const lineAt = (n: number, name: string, lng: number, groupId: string | null = null) =>
  backupTrace({
    id: testId(n),
    name,
    groupId,
    paths: [
      [
        [lng, 42.03],
        [lng + 0.003, 42.03],
      ],
    ],
  });

test("create a group, add traces by menu and drag, select part of it, and keep it after a reload", async ({
  page,
}) => {
  const a = lineAt(1, "A", -93.64);
  const b = lineAt(2, "B", -93.613);
  const name = "Farm";
  await importTraces(page, { traces: [a, b] });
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

  // A drag starts from the name, not the row center, because the center can be on the group menu.
  await row(page, b.id).getByTestId("trace-item").dragTo(group.getByTestId("group-row"));
  await expect(memberRow(group, b.id)).toBeVisible();
  await expect(group.getByTestId("group-count")).toHaveText("2");

  const groupBox = group.getByTestId("group-select");
  await groupBox.check();
  await expect(row(page, a.id).getByTestId("trace-select")).toBeChecked();
  await expect(row(page, b.id).getByTestId("trace-select")).toBeChecked();
  await expect.poll(() => drawnIds(page)).toEqual([a.id, b.id]);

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
  await expect.poll(() => drawnIds(page)).toEqual([a.id]);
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
  await expect.poll(() => drawnIds(page)).toEqual([a.id]);
});

test("rename a group, drag a trace out of it, and delete it without deleting its traces", async ({
  page,
}) => {
  const c = lineAt(1, "C", -93.64, GROUP_ID);
  const d = lineAt(2, "D", -93.613, GROUP_ID);
  await importTraces(page, { traces: [c, d], groups: [backupGroup(GROUP_ID, "Old")] });
  const group = page.locator(`[data-testid=group][data-group-id="${GROUP_ID}"]`);
  await expect(group).toBeVisible();
  const toggle = group.getByTestId("group-toggle");
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  await expect(memberRow(group, c.id)).toBeVisible();

  const newName = "New";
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
  await expect(page.locator(`[data-testid=group][data-group-id="${GROUP_ID}"]`)).toHaveCount(0);
  await expect(page.getByTestId("ungrouped").locator(`li[data-id="${c.id}"]`)).toBeVisible();
  await expect(page.getByTestId("ungrouped").locator(`li[data-id="${d.id}"]`)).toBeVisible();
});

test("a long group name does not widen the row menus", async ({ page }) => {
  const trace = lineAt(1, "Menu", -93.64);
  const name = "Fences to repair before the spring calving season starts in the north and the south";
  await importTraces(page, { traces: [trace], groups: [backupGroup(GROUP_ID, name)] });
  const traceMenu = row(page, trace.id).getByTestId("trace-menu");
  await expect(traceMenu.getByRole("option", { name: `Move to ${name}` })).toBeAttached();
  const traceMenuBox = await traceMenu.boundingBox();
  const groupMenuBox = await groupByName(page, name).getByTestId("group-menu").boundingBox();

  expect(traceMenuBox?.width).toBe(groupMenuBox?.width);
  expect(traceMenuBox?.width).toBeGreaterThanOrEqual(24);
  expect(traceMenuBox?.width).toBeLessThanOrEqual(44);
});
