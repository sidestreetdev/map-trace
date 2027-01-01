import { expect, type Page } from "@playwright/test";
import { drawDividedSquare, Login, logInToList, save, test } from "./fixtures.ts";

const labels = (page: Page) => page.getByTestId("section-label");
const visibleLabels = (page: Page) => labels(page).filter({ visible: true });
const labelsToggle = (page: Page) => page.getByTestId("section-labels-toggle");

interface LabelBox {
  text: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// One call reads all boxes, so the map cannot move between two labels.
const readVisibleLabelBoxes = (page: Page): Promise<LabelBox[]> =>
  labels(page).evaluateAll((elements) =>
    elements
      .filter((el) => el.checkVisibility({ visibilityProperty: true }))
      .map((el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return { text: el.textContent, left, top, right, bottom };
      }),
  );

const findOverlaps = (boxes: LabelBox[]): string[] =>
  boxes.flatMap((a, i) =>
    boxes
      .slice(i + 1)
      .filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
      .map((b) => `${a.text} / ${b.text}`),
  );

async function expectNoOverlap(page: Page): Promise<void> {
  const boxes = await readVisibleLabelBoxes(page);
  expect(boxes.length).toBeGreaterThan(0);
  expect(findOverlaps(boxes)).toEqual([]);
}

async function zoomTo(page: Page, zoom: number): Promise<void> {
  await page.evaluate((z) => {
    (window as unknown as { __mapTrace: import("maplibre-gl").Map }).__mapTrace.jumpTo({ zoom: z });
  }, zoom);
}

test.beforeEach(async ({ page }) => {
  await logInToList(page, Login.User);
});

test("labels of neighbor sections do not overlap at any zoom", async ({ page }) => {
  await drawDividedSquare(page, "Zoom");

  for (const zoom of [17, 16, 15.5, 15]) {
    await zoomTo(page, zoom);
    await expect(visibleLabels(page)).toHaveCount(2);
    await expectNoOverlap(page);
  }

  await zoomTo(page, 11);
  await expect(visibleLabels(page)).toHaveCount(1);
  await expect(page.getByTestId("section-area")).toHaveText([/ac/, /ac/]);

  await zoomTo(page, 17);
  await expect(visibleLabels(page)).toHaveText([/Section 1 · .*ac/, /Section 2 · .*ac/]);
});

test("labels do not overlap after a rename, a drag, and a hide", async ({ page }) => {
  await drawDividedSquare(page, "Edits");

  await page.getByTestId("section-name").nth(0).fill("North pasture by the creek");
  await expect(labels(page).filter({ hasText: "North pasture by the creek" })).toHaveCount(1);
  await expectNoOverlap(page);

  const corner = await page.locator('[data-testid=vertex][data-line=path][data-index="0"]').boundingBox();
  if (!corner) throw new Error("corner not found");
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  for (const distance of [20, 40, 60]) {
    await page.mouse.move(corner.x + distance, corner.y + distance);
    await expectNoOverlap(page);
  }
  await page.mouse.up();
  await expectNoOverlap(page);

  await labelsToggle(page).click();
  await expect(visibleLabels(page)).toHaveCount(0);
  await zoomTo(page, 15.5);
  await labelsToggle(page).click();
  await expect(visibleLabels(page)).not.toHaveCount(0);
  await expectNoOverlap(page);
});

test("a pan does not move a label in relation to its section", async ({ page }) => {
  await drawDividedSquare(page, "Pan");
  const before = await readVisibleLabelBoxes(page);

  await page.evaluate(() => {
    (window as unknown as { __mapTrace: import("maplibre-gl").Map }).__mapTrace.panBy([150, -90], {
      animate: false,
    });
  });

  const after = await readVisibleLabelBoxes(page);
  expect(after.map((b) => b.text)).toEqual(before.map((b) => b.text));
  after.forEach((box, i) => {
    // MapLibre rounds each label to whole pixels.
    expect(Math.abs(box.left + 150 - (before[i] as LabelBox).left)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.top - 90 - (before[i] as LabelBox).top)).toBeLessThanOrEqual(1);
  });
});

test("labels of the editor and of a selected trace do not overlap", async ({ page }) => {
  await drawDividedSquare(page, "Selected");
  await save(page);
  await page.getByTestId("back").click();
  await page.getByTestId("trace-select").check();
  await expect(visibleLabels(page)).toHaveCount(2);
  await expectNoOverlap(page);

  // The same square again, so that each anchor is at the anchor of a selected section.
  await drawDividedSquare(page, "Open");
  await expect(labels(page)).toHaveCount(4);
  await expectNoOverlap(page);
  await zoomTo(page, 15);
  await expectNoOverlap(page);
});
