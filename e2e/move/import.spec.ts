import { expect } from "@playwright/test";
import { Login, logInToList, test } from "../login/fixtures.ts";
import { exportTo, NEW_FILE, OLD_FILE } from "./files.ts";

test("imports the file into an account of the version with login", async ({ page }) => {
  await logInToList(page, Login.User);
  await page.getByTestId("backup-file").setInputFiles(OLD_FILE);
  await page.getByTestId("backup-import-yes").click();
  await expect(page.getByTestId("backup-status")).toContainText("Added 3 traces and 2 groups.");
  await page.reload();
  await expect(page.getByTestId("trace-item")).toHaveCount(3);
  await exportTo(page, NEW_FILE);
});
