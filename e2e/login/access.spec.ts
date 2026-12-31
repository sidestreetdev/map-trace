import { expect } from "@playwright/test";
import {
  createTrace,
  denyTraceQuery,
  disconnect,
  FIRESTORE_URL,
  Login,
  logIn,
  logInToList,
  reconnect,
  removeAccess,
  test,
  traceRow,
} from "./fixtures.ts";

const HOUR_MS = 3_600_000;

test("the user logs in, sees the list, and stays logged in after a reload", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("login-screen")).toBeVisible();
  await expect(page.locator("#map")).toBeHidden();
  await logInToList(page, Login.User);
  await expect(page.getByTestId("account-email")).toHaveText("user@example.com");
  await expect(page.getByTestId("trace-list")).toContainText("No traces yet");
  await page.reload();
  await expect(page.getByTestId("new-trace")).toBeVisible();
});

test("a person without access sees their address and can sign out", async ({ page }) => {
  await logIn(page, Login.Visitor);
  await expect(page.getByTestId("no-access-screen")).toContainText("does not have access");
  await expect(page.getByTestId("account-email")).toHaveText("visitor@example.com");
  await expect(page.getByTestId("trace-list")).toHaveCount(0);
  await page.getByTestId("sign-out").click();
  await expect(page.getByTestId("login-screen")).toBeVisible();
});

test("a user who loses the access while the app is open sees the no-access screen", async ({
  page,
  request,
}) => {
  await page.clock.install();
  await logInToList(page, Login.User);
  await removeAccess(request, "user@example.com");
  await page.getByTestId("new-trace").click();
  // After this time, the list comes from the server again.
  await page.clock.fastForward(HOUR_MS / 10);
  await page.getByTestId("back").click();
  await expect(page.getByTestId("no-access-screen")).toBeVisible();
});

// The access check and the trace query use different rules, so one can pass while the other fails.
test("a denied trace query with permitted access shows an error and sends no more requests", async ({
  page,
}) => {
  await denyTraceQuery(page);
  let requestCount = 0;
  page.on("request", (r) => {
    if (r.url().startsWith(FIRESTORE_URL)) requestCount++;
  });
  await logIn(page, Login.User);
  await expect(page.getByTestId("trace-list")).toContainText("Could not load traces");
  await expect(page.getByTestId("no-access-screen")).toHaveCount(0);

  const requestsAtError = requestCount;
  const QUIET_MS = 2000; // A reload of the page takes less than one second here.
  await page.waitForTimeout(QUIET_MS);
  expect(requestCount).toBe(requestsAtError);
  await expect(page.getByTestId("trace-list")).toContainText("Could not load traces");
});

// The test network has no internet, so the login window of Google cannot open.
test("a Google login without a network says so", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("login-google").click();
  await expect(page.getByTestId("login-error")).toContainText("Check your network connection");
});

test("a network error during the access check does not look like missing access", async ({ page }) => {
  await logInToList(page, Login.User);
  await disconnect(page);
  await page.reload();
  await expect(page.getByTestId("retry-screen")).toContainText("Check your network connection");
  await expect(page.getByTestId("no-access-screen")).toHaveCount(0);
  await reconnect(page);
  await page.getByTestId("retry").click();
  await expect(page.getByTestId("new-trace")).toBeVisible();
});

test("a failed token refresh keeps the user logged in and keeps the edits", async ({ page }) => {
  await page.clock.install();
  await logInToList(page, Login.User);
  await createTrace(page, "Fence");
  await page.getByTestId("trace-name").fill("Fence, edited");

  await disconnect(page);
  await page.clock.fastForward(2 * HOUR_MS);
  await page.getByTestId("save").click();
  await expect(page.getByTestId("error")).toContainText("Check your network connection");
  await expect(page.getByTestId("trace-name")).toHaveValue("Fence, edited");

  await reconnect(page);
  await page.getByTestId("save").click();
  await expect(page.getByTestId("save")).toHaveText("Saved");
});

test("a sign-out removes the data of the account, and the next account does not change its view", async ({
  page,
}) => {
  await logInToList(page, Login.User);
  await createTrace(page, "Secret field");
  await page.getByTestId("back").click();
  await page.getByTestId("trace-select").check();
  await page.evaluate(() => Object.assign(window, { isOldPage: true }));

  await traceRow(page, "Secret field").click();
  await page.getByTestId("sign-out").click();
  await expect(page.getByTestId("login-screen")).toBeVisible();
  // A new page has no memory of the old one.
  expect(await page.evaluate(() => "isOldPage" in window)).toBe(false);
  expect(new URL(page.url()).hash).toBe("#/");
  expect(await page.content()).not.toContain("Secret field");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("Secret field");

  await page.getByTestId(`login-${Login.Admin}`).click();
  await expect(page.getByTestId("trace-list")).toContainText("No traces yet");
  await page.getByTestId("sign-out").click();

  await page.getByTestId(`login-${Login.User}`).click();
  await expect(page.getByTestId("trace-select")).toBeChecked();
});

test("a sign-out asks before it discards unsaved changes", async ({ page }) => {
  await logInToList(page, Login.User);
  await createTrace(page, "Fence");
  await page.getByTestId("trace-name").fill("Fence, edited");
  await page.getByTestId("sign-out").click();
  await page.getByTestId("keep-editing").click();
  await expect(page.getByTestId("trace-name")).toHaveValue("Fence, edited");
  await page.getByTestId("sign-out").click();
  await page.getByTestId("discard").click();
  await expect(page.getByTestId("login-screen")).toBeVisible();
});

test("a sign-out in one tab also ends the other tab", async ({ page, context }) => {
  await logInToList(page, Login.User);
  await createTrace(page, "Fence");
  const other = await context.newPage();
  await other.goto("/");
  await expect(traceRow(other, "Fence")).toBeVisible();
  await page.getByTestId("sign-out").click();
  await expect(other.getByTestId("login-screen")).toBeVisible();
  await expect(traceRow(other, "Fence")).toHaveCount(0);
});
