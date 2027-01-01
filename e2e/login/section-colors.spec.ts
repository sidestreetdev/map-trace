import {
  checkFailedSectionColor,
  checkSectionColorStays,
  checkSectionFollowsTraceColor,
} from "../section-color-steps.ts";
import { disconnect, Login, logInToList, test } from "./fixtures.ts";

test.beforeEach(async ({ page }) => {
  await logInToList(page, Login.User);
});

test("a section color shows on the map and stays after an editor save and a reload", async ({ page }) => {
  await checkSectionColorStays(page, "Stay");
});

test("a section without its own color follows the trace color", async ({ page }) => {
  await checkSectionFollowsTraceColor(page, "Follow");
});

test("a failed save shows an error and the old color", async ({ page }) => {
  await checkFailedSectionColor(page, "Fail", () => disconnect(page));
});
