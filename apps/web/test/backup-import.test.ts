import { buildBackup, toBackupText } from "@map-trace/core/backup";
import { readTraceImport } from "@map-trace/core/backup-import";
import { describe, expect, it } from "vitest";
import {
  dividedTrace,
  exportText,
  GROUP,
  GROUP_ID,
  trace,
  traceId,
} from "../../../packages/core/src/backup-fixtures.ts";
import { OPEN } from "../../../packages/core/src/fixtures.ts";
import type { TraceApi } from "../src/api.ts";
import { deriveTraceId } from "../src/firestore-import.ts";
import { useStoreTestContext } from "./environment.ts";

const {
  openTab,
  countRequests,
  rejectWritesAfter,
  acceptWrites,
  beforeNextRequest,
  readDocument,
  seedDocument,
} = useStoreTestContext();

const line = (name: string) => ({ name, paths: OPEN, dividers: [], sections: [] });
const DIVIDED = dividedTrace(1);
const COLORED = {
  ...DIVIDED,
  sections: DIVIDED.sections.map((s, i) => (i === 0 ? { ...s, color: "#123456" } : s)),
};
const FILE = exportText([COLORED, trace(2), trace(3)]);
const ALL_ADDED = { addedTraces: 3, skippedTraces: 0, addedGroups: 1, skippedGroups: 0 };
const ALL_SKIPPED = { addedTraces: 0, skippedTraces: 3, addedGroups: 0, skippedGroups: 1 };
// "Not implemented". Firestore tries a transaction again after most other errors, and that takes many seconds.
const PERMANENT_ERROR = 501;

async function importInto(tab: TraceApi, text = FILE) {
  return tab.importTraces?.(readTraceImport(text, { now: Date.now() }), () => {});
}

/** The export without its date. */
async function exportFrom(tab: TraceApi) {
  const { exportedAt: _, ...data } = JSON.parse(toBackupText(buildBackup(await tab.loadAll(), new Date())));
  return data;
}

function contentOf(text: string) {
  const { exportedAt: _, ...data } = JSON.parse(text);
  return data;
}

describe("import into an empty account", () => {
  it("gives the same export again: dates, colors, sections, groups, and order", async () => {
    expect(await importInto(openTab("owner"))).toEqual(ALL_ADDED);
    expect(await exportFrom(openTab("owner"))).toEqual(contentOf(FILE));
  });

  it("makes the account the only person with a role", async () => {
    await importInto(openTab("owner"));
    expect(await readDocument(`traces/${traceId(1)}`)).toMatchObject({
      owner: "owner",
      managers: [],
      editors: [],
      readers: [],
      version: 1,
    });
  });

  it("shows the traces in the same tab without a new load", async () => {
    const tab = openTab("owner");
    await tab.list();
    await importInto(tab);
    expect((await tab.list()).map((t) => t.id).sort()).toEqual([traceId(1), traceId(2), traceId(3)]);
    expect(await tab.groups()).toEqual([GROUP]);
  });

  it("lets the user change an imported trace", async () => {
    const tab = openTab("owner");
    await importInto(tab);
    const saved = await tab.update(await tab.get(traceId(2)), line("New name"));
    expect(saved).toMatchObject({ name: "New name", version: 2, createdAt: trace(2).createdAt });
  });

  it("accepts the longest permitted name with emoji, and HTML as plain text", async () => {
    const names = ["🌾".repeat(100), "<img src=x onerror=alert(1)>"];
    await importInto(openTab("owner"), exportText(names.map((name, i) => trace(i + 1, { name }))));
    expect((await exportFrom(openTab("owner"))).traces.map((t: { name: string }) => t.name)).toEqual(names);
  });

  it("sends one write for each trace, and three requests for each group and for the order", async () => {
    const tab = openTab("owner");
    // The load has three requests. A transaction has a start with a read, and a commit.
    expect(await countRequests(() => importInto(tab))).toBeLessThanOrEqual(3 + 3 + 3 + 3);
  });
});

describe("import of traces that the account has", () => {
  it("skips everything the second time", async () => {
    await importInto(openTab("owner"));
    expect(await importInto(openTab("owner"))).toEqual(ALL_SKIPPED);
    expect(await exportFrom(openTab("owner"))).toEqual(contentOf(FILE));
  });

  it("keeps later changes of traces, groups, and the order", async () => {
    const tab = openTab("owner");
    await importInto(tab);
    await tab.update(await tab.get(traceId(1)), line("Changed"));
    await tab.setGroup(traceId(2), GROUP_ID);
    await tab.renameGroup(GROUP_ID, "New farm");
    await tab.reorder([traceId(3), traceId(1), traceId(2)]);
    const before = await exportFrom(tab);
    expect(await importInto(openTab("owner"))).toEqual(ALL_SKIPPED);
    expect(await exportFrom(openTab("owner"))).toEqual(before);
  });

  it("adds a deleted trace again, and changes no other trace", async () => {
    const tab = openTab("owner");
    const own = await tab.create(line("Own"));
    await importInto(tab);
    await tab.remove(traceId(1));
    expect(await importInto(tab)).toEqual({ ...ALL_SKIPPED, addedTraces: 1, skippedTraces: 2 });
    const { traces } = await openTab("owner").loadAll();
    expect(traces.map((t) => t.id).sort()).toEqual([traceId(1), traceId(2), traceId(3), own.id].sort());
    expect(traces.find((t) => t.id === own.id)).toMatchObject({ name: "Own", updatedAt: own.updatedAt });
    expect(traces.find((t) => t.id === traceId(1))?.groupId).toBe(GROUP_ID);
  });

  it("does not replace a damaged trace", async () => {
    await importInto(openTab("owner"));
    const path = `traces/${traceId(2)}`;
    const damaged = { ...(await readDocument(path)), geometry: "not JSON" };
    await seedDocument(path, damaged);
    expect(await importInto(openTab("owner"))).toEqual(ALL_SKIPPED);
    expect(await readDocument(path)).toEqual(damaged);
  });

  it("skips a trace that another person shares with the account", async () => {
    await importInto(openTab("manager"));
    const path = `traces/${traceId(2)}`;
    await seedDocument(path, { ...(await readDocument(path)), readers: ["owner@example.com"] });
    const counts = await importInto(openTab("owner"));
    expect(counts).toEqual({ addedTraces: 2, skippedTraces: 1, addedGroups: 1, skippedGroups: 0 });
    expect(await readDocument(path)).toMatchObject({ owner: "manager" });
  });
});

describe("import of a file from a different account", () => {
  it("adds copies with new ids, and adds no second copy later", async () => {
    await importInto(openTab("manager"));
    const before = await exportFrom(openTab("manager"));
    expect(await importInto(openTab("owner"))).toEqual(ALL_ADDED);
    expect(await importInto(openTab("owner"))).toEqual(ALL_SKIPPED);

    const copies = await exportFrom(openTab("owner"));
    const expected = contentOf(FILE);
    for (const t of expected.traces) t.id = await deriveTraceId("owner", t.id);
    expect(copies).toEqual(expected);
    expect(await exportFrom(openTab("manager"))).toEqual(before);
    // The order has no ids of the other account.
    expect((await readDocument("users/owner"))?.order).toHaveLength(3);
  });
});

describe("an import that stops", () => {
  // The writes are: the group, the order, and three traces.
  it.each([0, 1, 2, 3, 4])(
    "after %i writes has no incomplete trace, and the next import adds the rest",
    async (count) => {
      const tab = openTab("owner");
      rejectWritesAfter(count, PERMANENT_ERROR);
      await expect(importInto(tab)).rejects.toThrow("did not accept the change");
      acceptWrites();
      const { traces } = await openTab("owner").loadAll();
      expect(traces).toHaveLength(Math.max(0, count - 2));
      for (const { id, groupId } of traces) expect(groupId).toBe(id === traceId(1) ? GROUP_ID : null);

      const counts = await importInto(tab);
      expect(counts?.addedTraces).toBe(3 - traces.length);
      expect(await exportFrom(openTab("owner"))).toEqual(contentOf(FILE));
    },
  );

  it("tells the user about the daily limit", async () => {
    rejectWritesAfter(3, 429);
    await expect(importInto(openTab("owner"))).rejects.toThrow("daily limit");
  });

  it("continues with copies of traces from a different account", async () => {
    await importInto(openTab("manager"));
    // The group, the order, three rejected traces, the order with the new ids, and one copy.
    rejectWritesAfter(7, PERMANENT_ERROR);
    await expect(importInto(openTab("owner"))).rejects.toThrow("did not accept the change");
    acceptWrites();
    expect(await importInto(openTab("owner"))).toMatchObject({ addedTraces: 2, skippedTraces: 1 });
    const names = (await exportFrom(openTab("owner"))).traces.map((t: { name: string }) => t.name);
    expect(names).toEqual(["Divided", "Trace 2", "Trace 3"]);
  });
});

describe("a different tab during the import", () => {
  const FIRST_TRACE_WRITE = "documents:commit";

  /** Runs `action` after the order is saved and before the first trace is saved. */
  function beforeFirstTrace(action: () => Promise<unknown>) {
    beforeNextRequest(FIRST_TRACE_WRITE, async () => {
      beforeNextRequest(FIRST_TRACE_WRITE, async () => {
        beforeNextRequest(FIRST_TRACE_WRITE, action);
      });
    });
  }

  it("can change the order, and no trace is lost", async () => {
    const other = openTab("owner");
    const own = await other.create(line("Own"));
    beforeFirstTrace(() => other.reorder([own.id]));
    expect(await importInto(openTab("owner"))).toEqual(ALL_ADDED);
    const { traces } = await exportFrom(openTab("owner"));
    expect(traces.map((t: { id: string }) => t.id)).toEqual([own.id, traceId(1), traceId(2), traceId(3)]);
    expect(traces[1].groupId).toBe(GROUP_ID);
  });

  it("can import the same file, and each trace is there one time", async () => {
    const other = openTab("owner");
    beforeFirstTrace(() => importInto(other));
    expect(await importInto(openTab("owner"))).toEqual({
      addedTraces: 0,
      skippedTraces: 3,
      addedGroups: 1,
      skippedGroups: 0,
    });
    expect(await exportFrom(openTab("owner"))).toEqual(contentOf(FILE));
  });
});
