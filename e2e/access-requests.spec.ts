import { expect, type Page } from "@playwright/test";
import { createTrace, Login, logIn, logInToList, seedAccessRequests, test } from "./fixtures.ts";

const VISITOR = "visitor@example.com";

const requestRow = (page: Page, email: string) =>
  page.getByTestId("access-request").filter({ hasText: email });
const accountRow = (page: Page, email: string) =>
  page.getByTestId("access-account").filter({ hasText: email });

async function askForAccess(page: Page): Promise<void> {
  await logIn(page, Login.Visitor);
  await page.getByTestId("request-access").click();
  await expect(page.getByTestId("request-waiting")).toBeVisible();
}

async function openAccessScreen(page: Page): Promise<void> {
  await logInToList(page, Login.Admin);
  await page.getByTestId("access-link").click();
  await expect(accountRow(page, "admin@example.com")).toBeVisible();
}

/** The visitor asks in a second browser, and the admin opens the access screen in `page`. */
async function askAndOpenAccessScreen(page: Page, openSecondBrowser: () => Promise<Page>): Promise<Page> {
  const visitor = await openSecondBrowser();
  await askForAccess(visitor);
  await openAccessScreen(page);
  return visitor;
}

test("a person asks for access, an admin approves, and the person gets in", async ({
  page,
  openSecondBrowser,
}) => {
  const visitor = await openSecondBrowser();
  await askForAccess(visitor);
  await expect(visitor.getByTestId("request-access")).toHaveCount(0);
  await visitor.reload();
  await expect(visitor.getByTestId("request-waiting")).toBeVisible();
  await visitor.getByTestId("check-again").click();
  await expect(visitor.getByTestId("recheck-result")).toHaveText("You do not have access yet.");

  await logInToList(page, Login.Admin);
  await expect(page.getByTestId("access-link")).toHaveText("Access (1)");
  await page.getByTestId("access-link").click();
  await requestRow(page, VISITOR).getByTestId("request-approve").click();
  await expect(page.getByTestId("access-status")).toContainText(`${VISITOR} has access now`);
  await expect(page.getByTestId("no-requests")).toBeVisible();
  await expect(accountRow(page, VISITOR)).toContainText("Role: user");
  await expect(page.getByTestId("access-link")).toHaveText("Access");

  await visitor.getByTestId("check-again").click();
  await expect(visitor.getByTestId("new-trace")).toBeVisible();
  await expect(visitor.getByTestId("access-link")).toHaveCount(0);
  await visitor.context().close();
});

test("a declined person is not told, and can ask again", async ({ page, openSecondBrowser }) => {
  const visitor = await askAndOpenAccessScreen(page, openSecondBrowser);
  await requestRow(page, VISITOR).getByTestId("request-decline").click();
  await expect(page.getByTestId("no-requests")).toBeVisible();
  await expect(accountRow(page, VISITOR)).toHaveCount(0);

  await visitor.getByTestId("check-again").click();
  await expect(visitor.getByTestId("request-access")).toBeVisible();
  await expect(visitor.getByTestId("no-access-screen")).not.toContainText(/decline/i);
  await visitor.getByTestId("request-access").click();
  await expect(visitor.getByTestId("request-waiting")).toBeVisible();
  await visitor.context().close();
});

test("a second admin who decides later sees that the request is decided", async ({
  page,
  context,
  openSecondBrowser,
}) => {
  const visitor = await askAndOpenAccessScreen(page, openSecondBrowser);
  const other = await context.newPage();
  await other.goto("/#/access");
  await requestRow(other, VISITOR).getByTestId("request-decline").click();
  await expect(other.getByTestId("no-requests")).toBeVisible();

  await requestRow(page, VISITOR).getByTestId("request-approve").click();
  await expect(page.getByTestId("access-error")).toContainText("already decided");
  await expect(page.getByTestId("no-requests")).toBeVisible();
  await expect(accountRow(page, VISITOR)).toHaveCount(0);
  await visitor.context().close();
});

test("an admin adds an address, changes its role, and removes it after a confirmation", async ({ page }) => {
  await openAccessScreen(page);
  await page.getByTestId("access-address").fill("not an address");
  await page.getByTestId("access-add").click();
  await expect(page.getByTestId("access-error")).toContainText("Type one complete email address");
  await page.getByTestId("access-address").fill("New@Example.com");
  await page.getByTestId("access-add").click();
  const row = accountRow(page, "new@example.com");
  await expect(row).toContainText("Role: user");

  await row.getByTestId("account-make-admin").click();
  await expect(row.getByTestId("access-confirm")).toContainText("controls the access list");
  await row.getByTestId("access-confirm-cancel").click();
  await expect(row).toContainText("Role: user");
  await row.getByTestId("account-make-admin").click();
  await row.getByTestId("access-confirm-yes").click();
  await expect(row).toContainText("Role: admin");
  await row.getByTestId("account-make-user").click();
  await expect(row).toContainText("Role: user");

  await row.getByTestId("account-remove").click();
  await expect(row.getByTestId("access-confirm")).toContainText("Their traces stay in the database");
  await row.getByTestId("access-confirm-cancel").click();
  await expect(row).toBeVisible();
  await row.getByTestId("account-remove").click();
  await row.getByTestId("access-confirm-yes").click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(accountRow(page, "user@example.com")).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("an address with HTML shows as text", async ({ page }) => {
  await openAccessScreen(page);
  await page.getByTestId("access-address").fill("<img>@example.com");
  await page.getByTestId("access-add").click();
  await expect(accountRow(page, "<img>@example.com")).toBeVisible();
  await expect(page.locator("#panel-content img")).toHaveCount(0);
});

test("the own entry of an admin has no controls", async ({ page }) => {
  await openAccessScreen(page);
  await expect(accountRow(page, "admin@example.com")).toContainText("(you)");
  await expect(accountRow(page, "admin@example.com").getByRole("button")).toHaveCount(0);
  await expect(accountRow(page, "user@example.com").getByRole("button")).toHaveCount(2);
});

test("a user has no link, and the direct address shows the trace list", async ({ page }) => {
  await logInToList(page, Login.User);
  await expect(page.getByTestId("access-link")).toHaveCount(0);
  await page.goto("/#/access");
  await page.reload();
  await expect(page.getByTestId("trace-list")).toBeVisible();
  await expect(page.getByTestId("access-address")).toHaveCount(0);
});

test("an address that is not verified cannot ask, and the screen says why", async ({ page }) => {
  await logIn(page, Login.Unverified);
  await expect(page.getByTestId("address-not-verified")).toContainText("did not verify the address");
  await expect(page.getByTestId("request-access")).toHaveCount(0);
  await expect(page.getByTestId("sign-out")).toBeVisible();
});

test("the screen shows the oldest 100 requests and loads more on demand", async ({ page, store }) => {
  await seedAccessRequests(store, 102);
  await openAccessScreen(page);
  await expect(page.getByTestId("access-request")).toHaveCount(100);
  await expect(page.getByTestId("more-requests")).toContainText("oldest 100 of 102");
  await page.getByTestId("load-more-requests").click();
  await expect(page.getByTestId("access-request")).toHaveCount(102);
  await expect(page.getByTestId("more-requests")).toHaveCount(0);
  await expect(page.getByTestId("access-link")).toHaveText("Access (102)");
});

test("a failed count of the requests does not stop the list", async ({ page }) => {
  await page.route(/:runAggregationQuery/, (route) => route.abort());
  await logInToList(page, Login.Admin);
  await expect(page.getByTestId("trace-list")).toContainText("No traces yet");
  await expect(page.getByTestId("access-link")).toHaveText("Access");
  await expect(page.getByTestId("list-error")).toBeEmpty();
});

test("the access link asks before it discards unsaved changes", async ({ page }) => {
  await logInToList(page, Login.Admin);
  await createTrace(page, "Fence");
  await page.getByTestId("trace-name").fill("Fence, edited");
  await page.getByTestId("access-link").click();
  await page.getByTestId("keep-editing").click();
  await expect(page.getByTestId("trace-name")).toHaveValue("Fence, edited");
  await page.getByTestId("access-link").click();
  await page.getByTestId("discard").click();
  await expect(page.getByTestId("access-address")).toBeVisible();
  await page.getByTestId("access-back").click();
  await expect(page.getByTestId("trace-list")).toContainText("Fence");
});
