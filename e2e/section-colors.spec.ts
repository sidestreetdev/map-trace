import { expect, type Locator, type Page } from "@playwright/test";
import { disconnect, drawDividedSquare, Login, logInToList, save, test } from "./fixtures.ts";

const SECTION_COLOR = "#0a7f3c";
const TRACE_COLOR = "#b91c1c";

enum MapLayer {
  SelectionFill = "selection-fill",
  SelectionSectionLines = "selection-section-lines",
  EditorSectionLines = "section-lines",
}

const traceListRow = (page: Page, name: string): Locator =>
  page.locator("[data-testid=trace-list] li[data-id]", { hasText: name });

/** The different colors that the map draws in one layer, sorted. */
const drawnColors = (page: Page, layer: MapLayer): Promise<string[]> =>
  page.evaluate((id) => {
    const map = (window as unknown as { __mapTrace: import("maplibre-gl").Map }).__mapTrace;
    const features = map.queryRenderedFeatures({ layers: [id] });
    return [...new Set(features.map((f) => f.properties.color as string))].sort();
  }, layer);

const expectDrawn = (page: Page, layer: MapLayer, colors: string[]) =>
  expect.poll(() => drawnColors(page, layer)).toEqual(colors.toSorted());

/** Moves the color in an open picker, and does not close the picker. */
const dragPicker = (picker: Locator, color: string) =>
  picker.evaluate((input: HTMLInputElement, value) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, color);

/** Draws and saves a square with two sections, and opens its rows in the list with only the trace selected. */
async function createDividedTrace(page: Page, name: string) {
  await drawDividedSquare(page, name);
  await save(page);
  await page.getByTestId("back").click();
  const trace = traceListRow(page, name);
  await trace.getByTestId("sections-toggle").click();
  await trace.getByTestId("trace-select").check();
  const traceColor = await trace.getByTestId("trace-color").inputValue();
  await expectDrawn(page, MapLayer.SelectionFill, [traceColor]);
  return {
    trace,
    traceColor,
    first: trace.getByTestId("section-row").nth(0),
    second: trace.getByTestId("section-row").nth(1),
  };
}

test.beforeEach(async ({ page }) => {
  await logInToList(page, Login.User);
});

test("a section color shows on the map and stays after an editor save and a reload", async ({ page }) => {
  const { trace, traceColor, first, second } = await createDividedTrace(page, "Stay");
  const picker = first.getByTestId("section-color");
  await expect(picker).toHaveValue(traceColor);
  await expect(first.getByTestId("section-color-reset")).toBeHidden();

  await dragPicker(picker, "#123456");
  await expectDrawn(page, MapLayer.SelectionFill, ["#123456", traceColor]);
  await picker.fill(SECTION_COLOR);
  await expect(first.getByTestId("section-color-reset")).toBeVisible();
  await expect(second.getByTestId("section-color")).toHaveValue(traceColor);

  await page.reload();
  await expect(picker).toHaveValue(SECTION_COLOR);
  await expectDrawn(page, MapLayer.SelectionFill, [SECTION_COLOR, traceColor]);
  await expectDrawn(page, MapLayer.SelectionSectionLines, [SECTION_COLOR]);

  await trace.getByTestId("trace-item").click();
  await expectDrawn(page, MapLayer.EditorSectionLines, [SECTION_COLOR]);
  await page.getByTestId("section-name").nth(0).fill("Hay field");
  await page.locator("[data-testid=midpoint][data-line=path]").first().click();
  await save(page);
  await expectDrawn(page, MapLayer.EditorSectionLines, [SECTION_COLOR]);

  await page.getByTestId("back").click();
  await expect(trace.getByTestId("section-row").filter({ hasText: "Hay field" })).toHaveCount(1);
  await expect(picker).toHaveValue(SECTION_COLOR);
  await expect(second.getByTestId("section-color")).toHaveValue(traceColor);
  await expectDrawn(page, MapLayer.SelectionFill, [SECTION_COLOR, traceColor]);

  await trace.getByTestId("trace-select").uncheck();
  await first.getByTestId("section-select").check();
  await expectDrawn(page, MapLayer.SelectionFill, [SECTION_COLOR]);
});

test("a section without its own color follows the trace color", async ({ page }) => {
  const { trace, first, second } = await createDividedTrace(page, "Follow");
  await first.getByTestId("section-color").fill(SECTION_COLOR);
  await expect(first.getByTestId("section-color-reset")).toBeVisible();

  await dragPicker(trace.getByTestId("trace-color"), "#123456");
  await expect(second.getByTestId("section-color")).toHaveValue("#123456");
  await expectDrawn(page, MapLayer.SelectionFill, [SECTION_COLOR, "#123456"]);
  await trace.getByTestId("trace-color").fill(TRACE_COLOR);
  await expect(second.getByTestId("section-color")).toHaveValue(TRACE_COLOR);
  await expect(first.getByTestId("section-color")).toHaveValue(SECTION_COLOR);

  await first.getByTestId("section-color-reset").click();
  await expect(first.getByTestId("section-color")).toHaveValue(TRACE_COLOR);
  await expect(first.getByTestId("section-color-reset")).toBeHidden();
  await expectDrawn(page, MapLayer.SelectionFill, [TRACE_COLOR]);
  await expectDrawn(page, MapLayer.SelectionSectionLines, []);

  await page.reload();
  await expect(first.getByTestId("section-color")).toHaveValue(TRACE_COLOR);
  await expect(first.getByTestId("section-color-reset")).toBeHidden();
});

test("a failed save shows an error and the old color", async ({ page }) => {
  const { traceColor, first } = await createDividedTrace(page, "Fail");
  await first.getByTestId("section-color").fill(SECTION_COLOR);
  await expect(first.getByTestId("section-color-reset")).toBeVisible();

  await disconnect(page);
  await first.getByTestId("section-color").fill("#123456");
  await expect(page.getByTestId("list-error")).toContainText("Could not save the color");
  await expect(first.getByTestId("section-color")).toHaveValue(SECTION_COLOR);
  await expectDrawn(page, MapLayer.SelectionFill, [SECTION_COLOR, traceColor]);

  await first.getByTestId("section-color-reset").click();
  await expect(page.getByTestId("list-error")).toContainText("Could not save the color");
  await expect(first.getByTestId("section-color-reset")).toBeVisible();
  await expect(first.getByTestId("section-color")).toHaveValue(SECTION_COLOR);
});
