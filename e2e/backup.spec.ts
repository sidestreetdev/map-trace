import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

const PREFIX = "[e2e-backup]";

test.afterAll(async ({ request }) => {
  for (const url of ["/api/traces", "/api/groups"]) {
    const items: { id: string; name: string }[] = await (await request.get(url)).json();
    for (const item of items.filter(({ name }) => name.startsWith(PREFIX))) {
      await request.delete(`${url}/${item.id}`);
    }
  }
});

test("export all traces to a file", async ({ page, request }) => {
  await page.route(/arcgisonline\.com/, (route) => route.abort());
  const group = await (await request.post("/api/groups", { data: { name: `${PREFIX} Farm` } })).json();
  const paths = [
    [
      [-93.64, 42.03],
      [-93.63, 42.03],
    ],
  ];
  const trace = await (
    await request.post("/api/traces", { data: { name: `${PREFIX} Fence`, paths } })
  ).json();
  await request.patch(`/api/traces/${trace.id}`, { data: { groupId: group.id } });

  await page.goto("/");
  const downloading = page.waitForEvent("download");
  await page.getByTestId("backup-export").click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^map-trace-backup-\d{4}-\d{2}-\d{2}\.json$/);
  await expect(page.getByTestId("backup-status")).toContainText("Exported");
  const backup = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(backup).toMatchObject({ format: "map-trace-backup", formatVersion: 1 });
  expect(backup.groups).toContainEqual(group);
  expect(backup.traces).toContainEqual(
    expect.objectContaining({ id: trace.id, groupId: group.id, createdAt: trace.createdAt, paths }),
  );
});
