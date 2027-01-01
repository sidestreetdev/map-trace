import { type APIRequestContext, expect, test } from "@playwright/test";
import { exportTo, OLD_FILE } from "./files.ts";

const RING = [
  [-105, 40],
  [-104.9996, 40],
  [-104.9992, 40],
  [-104.9992, 40.0006],
  [-104.9996, 40.0006],
  [-105, 40.0006],
  [-105, 40],
];
const DIVIDER = [
  [-104.9996, 40],
  [-104.9996, 40.0006],
];
const LINE = [
  [-93.64, 42.03],
  [-93.63123456789012, 42.03],
];

async function post(request: APIRequestContext, url: string, data: object) {
  const response = await request.post(url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

test("exports the traces of the version without login", async ({ page, request }) => {
  for (const { id } of await (await request.get("/api/traces")).json())
    await request.delete(`/api/traces/${id}`);
  for (const { id } of await (await request.get("/api/groups")).json())
    await request.delete(`/api/groups/${id}`);

  const group = await post(request, "/api/groups", { name: "Farm <b>A</b>" });
  await post(request, "/api/groups", { name: "Empty group" });
  const field = await post(request, "/api/traces", { name: "Field", paths: [RING], dividers: [DIVIDER] });
  const sections = field.sections.map((s: { id: string; anchor: number[] }, i: number) => ({
    id: s.id,
    anchor: s.anchor,
    name: `Pasture ${i + 1}`,
  }));
  const renamed = await request.put(`/api/traces/${field.id}`, {
    data: { name: "Field", paths: [RING], dividers: [DIVIDER], sections },
  });
  expect(renamed.ok()).toBe(true);
  const colored = await request.patch(`/api/traces/${field.id}/sections/${field.sections[0].id}`, {
    data: { color: "#abcdef" },
  });
  expect(colored.ok()).toBe(true);
  const fence = await post(request, "/api/traces", {
    name: "Fence",
    paths: [LINE, DIVIDER],
    color: "#123456",
  });
  const lane = await post(request, "/api/traces", { name: "Lane", paths: [LINE] });
  await request.patch(`/api/traces/${field.id}`, { data: { groupId: group.id } });
  await request.patch(`/api/traces/${lane.id}`, { data: { groupId: group.id } });
  await request.put("/api/traces/order", { data: { ids: [fence.id, field.id, lane.id] } });

  await page.goto("/");
  await expect(page.getByTestId("backup-import")).toHaveCount(0);
  await exportTo(page, OLD_FILE);
  await expect(page.getByTestId("backup-status")).toHaveText("Exported 3 traces and 2 groups.");
});
