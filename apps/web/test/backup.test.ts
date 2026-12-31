import { describe, expect, it } from "vitest";
import { OPEN } from "../../../packages/core/src/fixtures.ts";
import { useStoreTestContext } from "./environment.ts";

const { openTab, countRequests } = useStoreTestContext();
const line = (name: string) => ({ name, paths: OPEN, dividers: [], sections: [] });

describe("loadAll", () => {
  it("gives the traces and groups that a different tab added after the list was read", async () => {
    const tab = openTab("owner");
    await tab.list();
    const other = openTab("owner");
    const trace = await other.create(line("Fence"));
    const group = await other.createGroup("Farm");
    await other.setGroup(trace.id, group.id);

    const all = await tab.loadAll();
    expect(all.traces).toEqual([await other.get(trace.id)]);
    expect(all.groups).toEqual([group]);
  });

  it("reads all traces with one query, not one request for each trace", async () => {
    const tab = openTab("owner");
    await tab.create(line("A"));
    await tab.create(line("B"));
    // The traces, the groups, and the order.
    expect(await countRequests(() => tab.loadAll())).toBe(3);
  });

  it("does not give the traces of a different account", async () => {
    await openTab("manager").create(line("Private"));
    expect(await openTab("owner").loadAll()).toEqual({ traces: [], groups: [] });
  });
});
