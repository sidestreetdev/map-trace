import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { createTrace, Login, logInToList, patchOnlyTrace, test } from "./fixtures.ts";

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
