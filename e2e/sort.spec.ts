import { expect, type Page } from "@playwright/test";
import {
  backupGroup,
  backupTrace,
  importTraces,
  Login,
  listedTraceIds,
  logInToList,
  traceRowById as row,
  test,
  testId,
  waitForWrites,
} from "./fixtures.ts";

const GROUP_ID = testId(100);

const setStoredSort = (page: Page, mode: string, direction: string) =>
  page.addInitScript((sort) => {
    // The script runs again on a reload, which must keep the sort that the test chose.
    if (!localStorage.getItem("map-trace.sort")) localStorage.setItem("map-trace.sort", sort);
  }, JSON.stringify({ mode, direction }));

test("sort by name, drag a trace in custom order, and keep both after a reload", async ({ page }) => {
  // Mixed case: a sort by character code puts "Banana" before "apple".
  const [apple, banana, cherry] = [testId(1), testId(2), testId(3)];
  await logInToList(page, Login.User);
  await importTraces(page, {
    traces: [
      backupTrace({ id: cherry, name: "cherry" }),
      backupTrace({ id: banana, name: "Banana" }),
      backupTrace({ id: apple, name: "apple" }),
    ],
  });
  await expect(row(page, apple)).toBeVisible();
  await row(page, banana).getByTestId("trace-select").check();
  await expect(page.getByTestId("selection-totals")).toContainText("1 selected");

  await page.getByTestId("trace-sort").selectOption("name");
  await expect(page.getByTestId("sort-direction")).toHaveText("↓ Desc");
  await expect.poll(() => listedTraceIds(page)).toEqual([cherry, banana, apple]);
  await page.getByTestId("sort-direction").click();
  await expect.poll(() => listedTraceIds(page)).toEqual([apple, banana, cherry]);
  await expect(row(page, banana).getByTestId("trace-select")).toBeChecked();
  await expect(page.getByTestId("selection-totals")).toContainText("1 selected");
  await expect(row(page, apple).getByTestId("trace-drag")).toHaveCount(0);

  // The custom order is the order in the imported file.
  await page.getByTestId("trace-sort").selectOption("custom");
  await expect(page.getByTestId("sort-direction")).toBeHidden();
  await expect.poll(() => listedTraceIds(page)).toEqual([cherry, banana, apple]);

  const saved = waitForWrites(page);
  await row(page, apple)
    .getByTestId("trace-drag")
    .dragTo(row(page, cherry), { targetPosition: { x: 40, y: 4 } });
  await saved;
  await expect.poll(() => listedTraceIds(page)).toEqual([apple, cherry, banana]);

  await page.reload();
  await expect(row(page, apple)).toBeVisible();
  await expect(page.getByTestId("trace-sort")).toHaveValue("custom");
  await expect.poll(() => listedTraceIds(page)).toEqual([apple, cherry, banana]);
  await expect(row(page, banana).getByTestId("trace-select")).toBeChecked();
});

test("move a trace with Alt+ArrowDown on its handle", async ({ page }) => {
  const [upper, lower] = [testId(1), testId(2)];
  await setStoredSort(page, "custom", "desc");
  await logInToList(page, Login.User);
  await importTraces(page, {
    traces: [backupTrace({ id: upper, name: "upper" }), backupTrace({ id: lower, name: "lower" })],
  });
  await expect.poll(() => listedTraceIds(page)).toEqual([upper, lower]);
  const handle = row(page, upper).getByTestId("trace-drag");
  await handle.focus();
  const saved = waitForWrites(page);
  await page.keyboard.press("Alt+ArrowDown");
  await saved;

  await expect.poll(() => listedTraceIds(page)).toEqual([lower, upper]);
  await expect(row(page, upper).getByTestId("trace-drag")).toBeFocused();
});

test("sort inside a group, and drag an ungrouped trace into a group in custom order", async ({ page }) => {
  const [alpha, beta, loose] = [testId(1), testId(2), testId(3)];
  await setStoredSort(page, "name", "asc");
  await logInToList(page, Login.User);
  await importTraces(page, {
    traces: [
      backupTrace({ id: loose, name: "loose" }),
      backupTrace({ id: beta, name: "Beta", groupId: GROUP_ID }),
      backupTrace({ id: alpha, name: "alpha", groupId: GROUP_ID }),
    ],
    groups: [backupGroup(GROUP_ID, "Group")],
  });
  const groupRow = page.locator(`[data-testid=group][data-group-id="${GROUP_ID}"]`);
  await groupRow.getByTestId("group-toggle").click();
  await expect(groupRow.locator(`li[data-id="${alpha}"]`)).toBeVisible();
  await expect.poll(() => listedTraceIds(page)).toEqual([alpha, beta, loose]);
  await page.getByTestId("sort-direction").click();
  await expect.poll(() => listedTraceIds(page)).toEqual([beta, alpha, loose]);

  // A drop on the upper half of a member row places the trace there and moves it into that group.
  await page.getByTestId("trace-sort").selectOption("custom");
  await expect.poll(() => listedTraceIds(page)).toEqual([beta, alpha, loose]);
  // One write for the group and one for the order.
  const saved = waitForWrites(page, 2);
  await row(page, loose)
    .getByTestId("trace-drag")
    .dragTo(row(page, alpha), { targetPosition: { x: 40, y: 4 } });
  await saved;
  await expect(groupRow.locator(`li[data-id="${loose}"]`)).toBeVisible();
  await expect.poll(() => listedTraceIds(page)).toEqual([beta, loose, alpha]);

  await page.reload();
  await expect(groupRow.locator(`li[data-id="${loose}"]`)).toBeVisible();
  await expect.poll(() => listedTraceIds(page)).toEqual([beta, loose, alpha]);
});
