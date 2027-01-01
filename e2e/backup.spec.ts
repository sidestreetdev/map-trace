import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import {
  backupFile,
  backupGroup,
  backupTrace,
  chooseBackupFile as chooseFile,
  createTrace,
  disconnect,
  Login,
  logInToList,
  patchOnlyTrace,
  reconnect,
  test,
  testId,
  traceRow,
} from "./fixtures.ts";

test("an export names the damaged traces that the file does not have", async ({ page, request }) => {
  await logInToList(page, Login.User);
  await createTrace(page, "Broken fence");
  await patchOnlyTrace(request, "geometry", "not JSON");
  await page.goto("/");
  await page.reload();
  await expect(page.getByTestId("damaged-traces")).toContainText("Broken fence");
  await createTrace(page, "Fence");
  await page.getByTestId("back").click();
  const downloading = page.waitForEvent("download");
  await page.getByTestId("backup-export").click();
  const file = await readFile(await (await downloading).path(), "utf8");
  await expect(page.getByTestId("backup-status")).toContainText("Exported 1 trace and 0 groups.");
  await expect(page.getByTestId("backup-status")).toContainText('"Broken fence"');
  expect(JSON.parse(file).traces.map((t: { name: string }) => t.name)).toEqual(["Fence"]);
  // The repository is public, and a backup must not add the account to it by mistake.
  expect(file).not.toContain("example.com");
});

const GROUP_ID = testId(100);
const HTML_NAME = "<img src=x onerror=document.title='changed'>";

const lineTrace = (n: number, name: string) =>
  backupTrace({ id: testId(n), name, groupId: n === 1 ? GROUP_ID : null });
const BACKUP = backupFile({
  groups: [backupGroup(GROUP_ID, `Group ${HTML_NAME}`)],
  traces: [lineTrace(1, "Fence"), lineTrace(2, HTML_NAME)],
});

test("an export of an imported file has the same traces and groups", async ({ page }) => {
  await logInToList(page, Login.User);
  await chooseFile(page, BACKUP);
  await page.getByTestId("backup-import-yes").click();
  await expect(page.getByTestId("trace-item")).toHaveCount(2);
  await page.reload();
  const downloading = page.waitForEvent("download");
  await page.getByTestId("backup-export").click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^map-trace-backup-\d{4}-\d{2}-\d{2}\.json$/);
  await expect(page.getByTestId("backup-status")).toHaveText("Exported 2 traces and 1 group.");
  const exported = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(exported).toMatchObject({ format: "map-trace-backup", formatVersion: 2, groups: BACKUP.groups });
  // The app calculates the length again.
  expect(exported.traces).toEqual(BACKUP.traces.map((t) => ({ ...t, distanceM: expect.any(Number) })));
});

test("an import shows its counts, and a second import adds nothing", async ({ page }) => {
  await logInToList(page, Login.User);
  await chooseFile(page, BACKUP);
  await expect(page.getByTestId("backup-confirm")).toContainText("2 traces and 1 group");
  await expect(page.getByTestId("backup-confirm")).toContainText("user@example.com");
  await expect(page.getByTestId("trace-item")).toHaveCount(0);
  await page.getByTestId("backup-import-yes").click();
  await expect(page.getByTestId("backup-status")).toContainText(
    "Added 2 traces and 1 group. Skipped 0 traces",
  );
  await expect(page.getByTestId("trace-item")).toHaveCount(2);

  await chooseFile(page, BACKUP);
  await page.getByTestId("backup-import-yes").click();
  await expect(page.getByTestId("backup-status")).toContainText(
    "Added 0 traces and 0 groups. Skipped 2 traces",
  );
  await page.reload();
  await expect(page.getByTestId("trace-item")).toHaveCount(2);
});

test("a name in the file adds no HTML to the page", async ({ page }) => {
  await logInToList(page, Login.User);
  await chooseFile(page, BACKUP);
  await page.getByTestId("backup-import-yes").click();
  await expect(traceRow(page, HTML_NAME)).toBeVisible();
  await expect(page.locator("#panel-content img")).toHaveCount(0);
  await expect(page).not.toHaveTitle("changed");

  // The message for a bad file has names too.
  await chooseFile(page, { ...BACKUP, traces: [{ ...lineTrace(3, HTML_NAME), color: "red" }] });
  await expect(page.getByTestId("backup-error")).toContainText(HTML_NAME);
  await expect(page.locator("#panel-content img")).toHaveCount(0);
});

test("a bad file shows all problems and adds nothing", async ({ page }) => {
  await logInToList(page, Login.User);
  await chooseFile(page, {
    ...BACKUP,
    traces: [
      { ...lineTrace(1, "Fence"), color: "red" },
      { ...lineTrace(2, "Lane"), paths: [] },
    ],
  });
  await expect(page.getByTestId("backup-error")).toContainText('Trace "Fence": A color');
  await expect(page.getByTestId("backup-error")).toContainText('Trace "Lane":');
  await expect(page.getByTestId("backup-confirm")).toBeHidden();

  await chooseFile(page, { ...BACKUP, formatVersion: 3 });
  await expect(page.getByTestId("backup-error")).toContainText("different format version");
  await page.reload();
  await expect(page.getByTestId("trace-item")).toHaveCount(0);
});

test("an import that loses the network can continue later", async ({ page }) => {
  await logInToList(page, Login.User);
  await chooseFile(page, BACKUP);
  await expect(page.getByTestId("backup-confirm")).toBeVisible();
  await disconnect(page);
  await page.getByTestId("backup-import-yes").click();
  await expect(page.getByTestId("backup-error")).toContainText("import the same file again", {
    timeout: 20_000,
  });
  await reconnect(page);
  await chooseFile(page, BACKUP);
  await page.getByTestId("backup-import-yes").click();
  await expect(page.getByTestId("backup-status")).toContainText("Added 2 traces and 1 group.");
  await expect(page.getByTestId("trace-item")).toHaveCount(2);
});

test("an import that ends on the access screen keeps the typed address", async ({ page }) => {
  await logInToList(page, Login.Admin);
  await chooseFile(page, BACKUP);
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/documents:commit/, async (route) => {
    await released;
    await route.continue();
  });
  // The access screen removes the panel from the page, but the handle can still read the result of the import.
  const status = await page.getByTestId("backup-status").elementHandle();
  await page.getByTestId("backup-import-yes").click();
  await page.getByTestId("access-link").click();
  await expect(page.getByTestId("access-account")).toHaveCount(2);
  await page.getByTestId("access-address").fill("new@example.com");
  release();
  await expect.poll(() => status?.textContent()).toContain("Added 2 traces and 1 group.");
  await expect(page.getByTestId("access-address")).toHaveValue("new@example.com");

  await page.getByTestId("access-back").click();
  await expect(page.getByTestId("backup-status")).toContainText("Added 2 traces and 1 group.");
  await expect(page.getByTestId("trace-item")).toHaveCount(2);
});
