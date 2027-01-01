import { expect } from "@playwright/test";
import {
  backupTrace,
  deleteStoredTrace,
  drawnSelection,
  importTraces,
  Login,
  logInToList,
  traceRowById as row,
  test,
  testId,
  waitForWrites,
} from "./fixtures.ts";

// The tests read the features that MapLibre drew in the selection line layer, not pixels, so they do not depend on
// imagery.

test.beforeEach(async ({ page }) => {
  await logInToList(page, Login.User);
});

test("select two traces, change a color, and unselect one", async ({ page }) => {
  // Two traces about 500 m apart, east and west of the default view, so the fit has to move the map.
  const a = backupTrace({
    id: testId(1),
    name: "Fence",
    color: "#22d3ee",
    paths: [
      [
        [-93.64, 42.031],
        [-93.637, 42.031],
      ],
    ],
  });
  const b = backupTrace({
    id: testId(2),
    name: "Field",
    color: "#e879f9",
    paths: [
      [
        [-93.613, 42.028],
        [-93.61, 42.028],
        [-93.611, 42.03],
        [-93.613, 42.028],
      ],
    ],
  });
  await importTraces(page, { traces: [a, b] });
  await expect(row(page, a.id)).toBeVisible();
  await expect(page.getByTestId("fit-selection")).toBeDisabled();
  expect(await drawnSelection(page)).toEqual({});

  await row(page, a.id).getByTestId("trace-select").check();
  await row(page, b.id).getByTestId("trace-select").check();
  await expect.poll(() => drawnSelection(page)).toEqual({ [a.id]: a.color, [b.id]: b.color });
  await expect(row(page, a.id).getByTestId("trace-color")).toHaveValue(a.color);

  // Fill sets the value and fires input and change, as closing the picker does.
  const NEW_COLOR = "#0a7f3c";
  const saved = waitForWrites(page);
  await row(page, a.id).getByTestId("trace-color").fill(NEW_COLOR);
  await expect.poll(() => drawnSelection(page)).toMatchObject({ [a.id]: NEW_COLOR });
  await saved;

  await page.reload();
  await expect(row(page, a.id).getByTestId("trace-color")).toHaveValue(NEW_COLOR);
  await expect(row(page, a.id).getByTestId("trace-select")).toBeChecked();
  await page.getByTestId("fit-selection").click();
  await expect.poll(() => drawnSelection(page)).toMatchObject({ [a.id]: NEW_COLOR });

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
  await expect.poll(() => drawnSelection(page)).not.toHaveProperty(b.id);
  await page.getByTestId("back").click();
  await expect(row(page, a.id).getByTestId("trace-select")).toBeChecked();
  await expect(row(page, b.id).getByTestId("trace-select")).toBeChecked();
  await page.getByTestId("fit-selection").click();
  await expect.poll(async () => Object.keys(await drawnSelection(page))).toHaveLength(2);

  await row(page, a.id).getByTestId("trace-select").uncheck();
  await expect.poll(() => drawnSelection(page)).toEqual({ [b.id]: b.color });
});

test("the totals line follows the selection", async ({ page, request }) => {
  // The big ring holds the small one, so the covered area is the area of the big ring.
  const big = backupTrace({
    id: testId(1),
    name: "Farm",
    paths: [
      [
        [-93.7, 42.0],
        [-93.69, 42.0],
        [-93.69, 42.01],
        [-93.7, 42.01],
        [-93.7, 42.0],
      ],
    ],
  });
  const small = backupTrace({
    id: testId(2),
    name: "Field",
    paths: [
      [
        [-93.696, 42.003],
        [-93.694, 42.003],
        [-93.694, 42.005],
        [-93.696, 42.005],
        [-93.696, 42.003],
      ],
    ],
  });
  const fence = backupTrace({
    id: testId(3),
    name: "Fence",
    paths: [
      [
        [-93.68, 42.0],
        [-93.679, 42.0],
      ],
    ],
  });
  await importTraces(page, { traces: [big, small, fence] });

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
  await deleteStoredTrace(request, small.id);
  await page.reload();
  await expect(row(page, big.id)).toBeVisible();
  await expect(totals).toBeHidden();
});

test("select all and deselect all", async ({ page }) => {
  const line = (n: number, name: string, lng: number) =>
    backupTrace({
      id: testId(n),
      name,
      paths: [
        [
          [lng, 42.02],
          [lng + 0.002, 42.02],
        ],
      ],
    });
  const a = line(1, "North fence", -93.66);
  const b = line(2, "South fence", -93.65);
  await importTraces(page, { traces: [a, b] });
  await expect(row(page, b.id)).toBeVisible();

  const selectAll = page.getByTestId("select-all");
  const deselectAll = page.getByTestId("deselect-all");
  const boxes = page.getByTestId("trace-select");
  await expect(selectAll).toBeEnabled();
  await expect(deselectAll).toBeDisabled();
  expect(await drawnSelection(page)).toEqual({});

  await row(page, a.id).getByTestId("trace-select").check();
  await expect(selectAll).toBeEnabled();
  await expect(deselectAll).toBeEnabled();

  await selectAll.click();
  await expect(selectAll).toBeDisabled();
  await expect(deselectAll).toBeEnabled();
  for (const box of await boxes.all()) await expect(box).toBeChecked();
  await expect.poll(async () => Object.keys(await drawnSelection(page)).sort()).toEqual([a.id, b.id]);
  await expect(page.getByTestId("selection-totals")).toHaveText(/^2 selected /);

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
  await expect.poll(() => drawnSelection(page)).toEqual({});
  await expect(page.getByTestId("selection-totals")).toBeHidden();

  await page.reload();
  await expect(row(page, a.id)).toBeVisible();
  await expect(deselectAll).toBeDisabled();
  await expect(row(page, a.id).getByTestId("trace-select")).not.toBeChecked();
});
