import type { Page } from "@playwright/test";

// `make e2e-move` mounts this folder in both runs, and then compares the two files.
export const OLD_FILE = "/move/old.json";
export const NEW_FILE = "/move/new.json";

export async function exportTo(page: Page, file: string): Promise<void> {
  const downloading = page.waitForEvent("download");
  await page.getByTestId("backup-export").click();
  await (await downloading).saveAs(file);
}
