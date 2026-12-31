import { expect } from "@playwright/test";
import { createTrace, Login, logInToList, patchOnlyTrace, save, test, traceRow } from "./fixtures.ts";

test("the user creates and edits a trace, and it is there after a reload", async ({ page }) => {
  await logInToList(page, Login.User);
  await createTrace(page, "Fence");
  const distance = (await page.getByTestId("distance").textContent()) as string;
  await page.getByTestId("trace-name").fill("North fence");
  await save(page);

  await page.reload();
  await expect(page.getByTestId("trace-name")).toHaveValue("North fence");
  await expect(page.getByTestId("distance")).toHaveText(distance);
  await expect(page.getByTestId("vertex")).toHaveCount(2);
  await page.getByTestId("back").click();
  await expect(traceRow(page, "North fence")).toContainText(distance);
});

test("a conflict between two tabs keeps the edits until the user discards them", async ({
  page,
  context,
}) => {
  await logInToList(page, Login.User);
  await createTrace(page, "Fence");
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.getByTestId("trace-name")).toHaveValue("Fence");
  await other.getByTestId("trace-name").fill("Fence 2");
  await save(other);
  await page.reload();
  await expect(page.getByTestId("trace-name")).toHaveValue("Fence 2");

  await page.getByTestId("trace-name").fill("From the first tab");
  await save(page);
  await other.getByTestId("trace-name").fill("From the second tab");
  await other.getByTestId("save").click();
  await expect(other.getByTestId("conflict")).toContainText("changed somewhere else");
  await other.getByTestId("conflict-keep").click();
  await expect(other.getByTestId("conflict")).toBeHidden();
  await expect(other.getByTestId("trace-name")).toHaveValue("From the second tab");

  // The version of the open trace stays the same, so a second save finds the conflict again.
  await other.getByTestId("save").click();
  await expect(other.getByTestId("conflict")).toBeVisible();
  await expect(other.getByTestId("notice")).toBeEmpty();
  await expect(other.getByTestId("trace-name")).toHaveValue("From the second tab");

  await other.getByTestId("conflict-discard").click();
  await expect(other.getByTestId("trace-name")).toHaveValue("From the first tab");
  await other.getByTestId("trace-name").fill("From both tabs");
  await save(other);
});

test("the list names a damaged trace, and its owner deletes it after a confirmation", async ({
  page,
  request,
}) => {
  await logInToList(page, Login.User);
  await createTrace(page, "Broken fence");
  await patchOnlyTrace(request, "geometry", "not JSON");
  await page.goto("/");
  await page.reload();
  const damaged = page.getByTestId("damaged-traces");
  await expect(damaged).toContainText("Broken fence");
  await expect(traceRow(page, "Broken fence")).toHaveCount(0);

  await page.getByTestId("damaged-delete").click();
  await page.getByTestId("damaged-cancel").click();
  await expect(damaged).toContainText("Broken fence");
  await page.getByTestId("damaged-delete").click();
  await page.getByTestId("damaged-delete-yes").click();
  await expect(damaged).toBeHidden();
  await page.reload();
  await expect(page.getByTestId("trace-list")).toContainText("No traces yet");
  await expect(damaged).toBeHidden();
});
