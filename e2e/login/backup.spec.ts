import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import {
  createTrace,
  disconnect,
  Login,
  logInToList,
  patchOnlyTrace,
  reconnect,
  test,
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

const GROUP_ID = "00000000-0000-4000-8000-0000000000aa";
const HTML_NAME = "<img src=x onerror=document.title='changed'>";

const lineTrace = (n: number, name: string) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  name,
  color: "#123456",
  groupId: n === 1 ? GROUP_ID : null,
  createdAt: "2024-05-01T12:00:00.000Z",
  updatedAt: "2024-05-02T12:00:00.000Z",
  distanceM: 1,
  areaAcres: null,
  paths: [
    [
      [-93.64, 42.03],
      [-93.63, 42.03],
    ],
  ],
  dividers: [],
  sections: [],
});
// Version 1, so that these tests also show that the app still reads old files.
const BACKUP = {
  format: "map-trace-backup",
  formatVersion: 1,
  exportedAt: "2025-01-01T00:00:00.000Z",
  groups: [{ id: GROUP_ID, name: `Group ${HTML_NAME}`, createdAt: "2024-05-01T12:00:00.000Z" }],
  traces: [lineTrace(1, "Fence"), lineTrace(2, HTML_NAME)],
};

const chooseFile = (page: Page, backup: object) =>
  page.getByTestId("backup-file").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)),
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
