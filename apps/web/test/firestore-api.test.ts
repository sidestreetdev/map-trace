import type { DocumentData } from "firebase/firestore";
import { Timestamp } from "firebase/firestore";
import { describe, expect, it } from "vitest";
import { PALETTE } from "../../../packages/core/src/color.ts";
import { CENTER, FIELD, N, OPEN, S, TRIANGLE, W } from "../../../packages/core/src/fixtures.ts";
import { AccessMode, emailOf } from "../../../packages/firestore/test/environment.ts";
import type { Section, TraceInput } from "../src/api.ts";
import { LIST_MAX_AGE_MS, TRACE_MAX_AGE_MS } from "../src/firestore-api.ts";
import { TraceConflictError } from "../src/store-errors.ts";
import { useStoreTestContext } from "./environment.ts";

const { openTab, seedDocument, readDocument, countRequests, passTime, disconnect, beforeNextRequest } =
  useStoreTestContext();

const MISSING_ID = "00000000-0000-4000-8000-000000000000";
const SEEDED_ID = "11111111-1111-4111-8111-111111111111";
/** The seeded trace, as a tab opens it before anybody saves it. */
const SEEDED = { id: SEEDED_ID, version: 1 };
const OLD_DATE = Timestamp.fromDate(new Date("2024-05-01T12:00:00Z"));
const CONFLICT_MESSAGE = "This trace was changed somewhere else. Open it again to see the changes.";
const UNREACHABLE_MESSAGE = "The server did not answer. Check your network connection.";
const NO_ACCESS_MESSAGE = "Your account does not have access to this app.";
const VIEW_ONLY_MESSAGE = "You can view this trace, but you cannot change it.";
const COMMIT = ":commit";

const traceInput = (name: string, changes: Partial<TraceInput> = {}): TraceInput => ({
  name,
  paths: OPEN,
  dividers: [],
  sections: [],
  ...changes,
});
const DIVIDED = {
  paths: [FIELD],
  dividers: [
    [S, CENTER, N],
    [W, CENTER],
  ],
};

/** A stored trace of the account `owner`. */
const storedTrace = (changes: DocumentData = {}): DocumentData => ({
  owner: "owner",
  managers: [],
  editors: [],
  readers: [],
  version: 1,
  name: "Seeded",
  color: "#facc15",
  geometry: JSON.stringify({ paths: OPEN, dividers: [] }),
  isClosed: false,
  distanceM: 100,
  areaAcres: null,
  sections: [],
  createdAt: OLD_DATE,
  updatedAt: OLD_DATE,
  ...changes,
});
const seedTrace = (changes?: DocumentData) => seedDocument(`traces/${SEEDED_ID}`, storedTrace(changes));
const shareWithEveryRole = () =>
  seedTrace({ managers: [emailOf("manager")], editors: [emailOf("editor")], readers: [emailOf("reader")] });

/** Two saves in the same millisecond have the same time. */
const passServerTime = () => new Promise((resolve) => setTimeout(resolve, 5));
const listNames = async (tab: { list(): Promise<{ name: string }[]> }) =>
  (await tab.list()).map((t) => t.name).sort();
const listByPosition = async (tab: ReturnType<typeof openTab>) =>
  (await tab.list()).sort((a, b) => a.position - b.position).map((t) => t.id);

describe("create and get", () => {
  it("gives the saved trace, and a new tab gets the same one", async () => {
    const created = await openTab("owner").create(traceInput("Farm", DIVIDED));
    expect(created).toMatchObject({ name: "Farm", isClosed: true, groupId: null, ...DIVIDED });
    expect(created.sections).toHaveLength(3);
    expect(await openTab("owner").get(created.id)).toEqual(created);
  });

  it("gives an id that the route of the app accepts", async () => {
    expect((await openTab("owner").create(traceInput("Farm"))).id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("gives each trace its own color while one is free", async () => {
    const tab = openTab("owner");
    for (let i = 0; i < PALETTE.length; i++) await tab.create(traceInput(`Trace ${i}`));
    expect(new Set((await tab.list()).map((t) => t.color)).size).toBe(PALETTE.length);
  });

  it("puts a new trace at the top of the custom order", async () => {
    const tab = openTab("owner");
    const first = await tab.create(traceInput("First"));
    const second = await tab.create(traceInput("Second"));
    await tab.reorder([first.id, second.id]);
    const third = await tab.create(traceInput("Third"));
    expect(await listByPosition(tab)).toEqual([third.id, first.id, second.id]);
  });

  it("rejects a ring that crosses itself with the message for the user", async () => {
    const bowTie = [
      [
        [-93.1, 44.9],
        [-93.0, 45.0],
        [-93.0, 44.9],
        [-93.1, 45.0],
        [-93.1, 44.9],
      ],
    ] as TraceInput["paths"];
    await expect(openTab("owner").create(traceInput("Bow tie", { paths: bowTie }))).rejects.toThrow(
      "Ring crosses itself",
    );
  });

  it("rejects an unknown id", async () => {
    await expect(openTab("owner").get(MISSING_ID)).rejects.toThrow("Trace not found");
  });

  it("does not let a change of the returned points change the memory", async () => {
    const tab = openTab("owner");
    const { id } = await tab.create(traceInput("Farm"));
    (await tab.get(id)).paths[0]?.pop();
    expect((await tab.get(id)).paths).toEqual(OPEN);
  });

  it("does not let a change of the input points change the memory", async () => {
    const tab = openTab("owner");
    const input = structuredClone(traceInput("Farm"));
    const { id } = await tab.create(input);
    input.paths[0]?.pop();
    expect((await tab.get(id)).paths).toEqual(OPEN);
  });
});

describe("update", () => {
  it("saves the new content, keeps the color, and changes updatedAt", async () => {
    const tab = openTab("owner");
    await seedTrace();
    const before = await tab.get(SEEDED_ID);
    const saved = await tab.update(before, traceInput("Renamed", { paths: TRIANGLE }));
    expect(saved).toMatchObject({ name: "Renamed", isClosed: true, color: before.color });
    expect(saved.createdAt).toBe(before.createdAt);
    expect(Date.parse(saved.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt));
    expect(await openTab("owner").get(SEEDED_ID)).toEqual(saved);
  });

  it("saves the same open trace many times", async () => {
    const tab = openTab("owner");
    const one = await tab.create(traceInput("One"));
    const two = await tab.update(one, traceInput("Two"));
    expect((await tab.update(two, traceInput("Three"))).name).toBe("Three");
    expect(await readDocument(`traces/${one.id}`)).toMatchObject({ name: "Three", version: 3 });
  });

  it("keeps the ids of the sections", async () => {
    const tab = openTab("owner");
    const created = await tab.create(traceInput("Farm", DIVIDED));
    const sections = created.sections.map(({ id, anchor }) => ({ id, name: `Field ${id}`, anchor }));
    const saved = await tab.update(created, traceInput("Farm", { ...DIVIDED, sections }));
    expect(saved.sections.map(({ id, name, anchor }) => ({ id, name, anchor }))).toEqual(sections);
  });

  it("rejects an unknown id", async () => {
    await expect(openTab("owner").update({ id: MISSING_ID, version: 1 }, traceInput("x"))).rejects.toThrow(
      "Trace not found",
    );
  });

  it("keeps the stored trace if a divider breaks a rule", async () => {
    const tab = openTab("owner");
    const created = await tab.create(traceInput("Farm", DIVIDED));
    const broken = traceInput("Farm 2", { paths: [FIELD], dividers: [[S, CENTER]] });
    await expect(tab.update(created, broken)).rejects.toThrow("A divider end must touch the boundary");
    expect(await openTab("owner").get(created.id)).toEqual(created);
  });

  it("uses the server time for updatedAt if the clock of the computer is wrong", async () => {
    const tab = openTab("owner");
    const created = await tab.create(traceInput("Farm"));
    const ONE_DAY_MS = 86_400_000;
    passTime(ONE_DAY_MS);
    const { updatedAt } = await tab.update(created, traceInput("Farm 2"));
    expect(Date.parse(updatedAt)).toBeLessThan(Date.now() + ONE_DAY_MS / 2);
  });
});

describe("version conflicts between two tabs", () => {
  const openInTwoTabs = async () => {
    await seedTrace();
    const [first, second] = [openTab("owner"), openTab("owner")];
    const [openInFirst, openInSecond] = await Promise.all([first.get(SEEDED_ID), second.get(SEEDED_ID)]);
    return { first, second, openInFirst, openInSecond };
  };

  it("rejects the second save and keeps the first one", async () => {
    const { first, second, openInFirst, openInSecond } = await openInTwoTabs();
    await first.update(openInFirst, traceInput("From first"));
    const save = second.update(openInSecond, traceInput("From second"));
    await expect(save).rejects.toBeInstanceOf(TraceConflictError);
    await expect(save).rejects.toThrow(CONFLICT_MESSAGE);
    expect(await readDocument(`traces/${SEEDED_ID}`)).toMatchObject({ name: "From first" });
  });

  it("rejects each further save until the user opens the trace again", async () => {
    const { first, second, openInFirst, openInSecond } = await openInTwoTabs();
    await first.update(openInFirst, traceInput("From first"));
    await expect(second.update(openInSecond, traceInput("a"))).rejects.toThrow(CONFLICT_MESSAGE);
    await expect(second.update(openInSecond, traceInput("b"))).rejects.toThrow(CONFLICT_MESSAGE);
    const openedAgain = await second.get(SEEDED_ID);
    expect(openedAgain.name).toBe("From first");
    expect((await second.update(openedAgain, traceInput("c"))).name).toBe("c");
  });

  it("still finds the conflict after the list loaded the newer version", async () => {
    const { first, second, openInFirst, openInSecond } = await openInTwoTabs();
    await first.update(openInFirst, traceInput("From first"));
    passTime(LIST_MAX_AGE_MS + 1);
    expect(await listNames(second)).toEqual(["From first"]);
    await expect(second.update(openInSecond, traceInput("x"))).rejects.toThrow(CONFLICT_MESSAGE);
  });

  it("still finds the conflict after a later get of the newer version", async () => {
    const { first, second, openInFirst, openInSecond } = await openInTwoTabs();
    await first.update(openInFirst, traceInput("From first"));
    passTime(TRACE_MAX_AGE_MS + 1);
    expect((await second.get(SEEDED_ID)).name).toBe("From first");
    await expect(second.update(openInSecond, traceInput("x"))).rejects.toThrow(CONFLICT_MESSAGE);
    expect(await readDocument(`traces/${SEEDED_ID}`)).toMatchObject({ name: "From first" });
  });

  it("gives a conflict after a color change in a different tab", async () => {
    const { first, second, openInSecond } = await openInTwoTabs();
    await first.setColor(SEEDED_ID, "#123456");
    await expect(second.update(openInSecond, traceInput("x"))).rejects.toThrow(CONFLICT_MESSAGE);
  });

  it("saves a trace that was opened after a color change in the same tab, and keeps the new color", async () => {
    const { first } = await openInTwoTabs();
    await first.setColor(SEEDED_ID, "#123456");
    expect(await first.update(await first.get(SEEDED_ID), traceInput("Renamed"))).toMatchObject({
      name: "Renamed",
      color: "#123456",
    });
  });

  it("keeps the conflict if a different tab saved before a color change in this tab", async () => {
    const { first, second, openInFirst, openInSecond } = await openInTwoTabs();
    await first.update(openInFirst, traceInput("From first"));
    await second.setColor(SEEDED_ID, "#123456");
    await expect(second.update(openInSecond, traceInput("x"))).rejects.toThrow(CONFLICT_MESSAGE);
    expect(await readDocument(`traces/${SEEDED_ID}`)).toMatchObject({ name: "From first" });
  });
});

describe("failures that are not conflicts", () => {
  it("says that a trace is missing if a different tab deleted it", async () => {
    const [first, second] = [openTab("owner"), openTab("owner")];
    await seedTrace();
    await second.get(SEEDED_ID);
    await first.remove(SEEDED_ID);
    await expect(second.update(SEEDED, traceInput("x"))).rejects.toThrow("Trace not found");
  });

  it.each([
    ["setColor", (tab: ReturnType<typeof openTab>) => tab.setColor(SEEDED_ID, "#123456")],
    ["setGroup", (tab: ReturnType<typeof openTab>) => tab.setGroup(SEEDED_ID, null)],
    ["remove", (tab: ReturnType<typeof openTab>) => tab.remove(SEEDED_ID)],
  ])("%s says that a trace is missing if a different tab deleted it", async (_name, change) => {
    const [first, second] = [openTab("owner"), openTab("owner")];
    await seedTrace();
    await second.list();
    await first.remove(SEEDED_ID);
    await expect(change(second)).rejects.toThrow("Trace not found");
  });

  it("says that a trace is missing if it is not shared any more", async () => {
    await shareWithEveryRole();
    const tab = openTab("editor");
    await tab.get(SEEDED_ID);
    await seedTrace();
    await expect(tab.update(SEEDED, traceInput("x"))).rejects.toThrow("Trace not found");
  });

  it("says that the account lost its access to the app", async () => {
    const tab = openTab("unlisted");
    await seedDocument("config/access", { mode: AccessMode.Open });
    const created = await tab.create(traceInput("Farm"));
    await seedDocument("config/access", { mode: AccessMode.List });
    await expect(tab.update(created, traceInput("x"))).rejects.toThrow(NO_ACCESS_MESSAGE);
    await expect(openTab("unlisted").list()).rejects.toThrow(NO_ACCESS_MESSAGE);
  });

  it.each([
    ["list", (tab: ReturnType<typeof openTab>) => tab.list()],
    ["update", (tab: ReturnType<typeof openTab>) => tab.update(SEEDED, traceInput("x"))],
    ["setColor", (tab: ReturnType<typeof openTab>) => tab.setColor(SEEDED_ID, "#123456")],
    ["createGroup", (tab: ReturnType<typeof openTab>) => tab.createGroup("North")],
  ])("%s says that the server did not answer if there is no network", async (_name, call) => {
    const tab = openTab("owner");
    await seedTrace();
    await tab.get(SEEDED_ID);
    disconnect();
    passTime(LIST_MAX_AGE_MS + 1);
    await expect(call(tab)).rejects.toThrow(UNREACHABLE_MESSAGE);
  });

  it("works again after a failed call", async () => {
    const tab = openTab("owner");
    await expect(tab.renameGroup(MISSING_ID, "x")).rejects.toThrow("Group not found");
    expect(await tab.list()).toEqual([]);
  });

  it("reports a save as done if only the read of the server time fails", async () => {
    const tab = openTab("owner");
    await seedTrace();
    await tab.get(SEEDED_ID);
    beforeNextRequest(COMMIT, async () =>
      beforeNextRequest(":batchGet", () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    expect((await tab.update(SEEDED, traceInput("Saved"))).name).toBe("Saved");
    expect(await readDocument(`traces/${SEEDED_ID}`)).toMatchObject({ name: "Saved", version: 2 });
  });
});

describe("setColor", () => {
  it("changes the color in lowercase and keeps updatedAt", async () => {
    const tab = openTab("owner");
    await seedTrace();
    const [before] = await tab.list();
    expect(await tab.setColor(SEEDED_ID, "#ABCDEF")).toEqual({ ...before, color: "#abcdef" });
    expect(await openTab("owner").list()).toEqual([{ ...before, color: "#abcdef" }]);
  });

  it("does not undo a save that a different tab made first", async () => {
    const [first, second] = [openTab("owner"), openTab("owner")];
    await seedTrace();
    await second.list();
    await first.update(SEEDED, traceInput("From first"));
    expect(await second.setColor(SEEDED_ID, "#123456")).toMatchObject({ name: "From first" });
  });

  it("rejects a color that is not a hex color", async () => {
    await expect(openTab("owner").setColor(SEEDED_ID, "red")).rejects.toThrow(
      "A color must look like #1a2b3c.",
    );
  });
});

describe("setSectionColor", () => {
  /** A saved trace with three sections, and a tab of its owner. */
  async function createDivided() {
    const tab = openTab("owner");
    const created = await tab.create(traceInput("Farm", DIVIDED));
    const [first, second] = created.sections as [Section, Section];
    return { tab, created, first, second };
  }
  const readColors = async (id: string) => (await openTab("owner").get(id)).sections.map((s) => s.color);

  it("saves the color in lowercase, and changes updatedAt and nothing else", async () => {
    const { tab, created, first } = await createDivided();
    await passServerTime();
    const [before] = await tab.list();
    const saved = await tab.setSectionColor(created.id, first.id, "#ABCDEF");
    expect(saved).toEqual({
      ...before,
      updatedAt: expect.any(String),
      sections: before?.sections.map((s) => (s.id === first.id ? { ...s, color: "#abcdef" } : s)),
    });
    expect(Date.parse(saved.updatedAt)).toBeGreaterThan(Date.parse(created.updatedAt));
    expect(await openTab("owner").list()).toEqual([saved]);
  });

  it("removes the stored color with null", async () => {
    const { tab, created, first } = await createDivided();
    await tab.setSectionColor(created.id, first.id, "#123456");
    await tab.setSectionColor(created.id, first.id, null);
    expect(await readColors(created.id)).toEqual([null, null, null]);
    const stored = (await readDocument(`traces/${created.id}`)) as DocumentData;
    expect(stored.sections[0]).not.toHaveProperty("color");
  });

  it("stays after an editor save that renames the sections", async () => {
    const { tab, created, first } = await createDivided();
    await tab.setSectionColor(created.id, first.id, "#123456");
    const opened = await tab.get(created.id);
    const sections = opened.sections.map(({ id, anchor }) => ({ id, name: "Renamed", anchor }));
    await tab.update(opened, traceInput("Farm", { ...DIVIDED, sections }));
    expect(await readColors(created.id)).toEqual(["#123456", null, null]);
  });

  it("keeps the change that a different tab made to another section", async () => {
    const { tab, created, first, second } = await createDivided();
    await openTab("owner").setSectionColor(created.id, first.id, "#111111");
    await tab.setSectionColor(created.id, second.id, "#222222");
    expect(await readColors(created.id)).toEqual(["#111111", "#222222", null]);
  });

  it("gives a conflict to an editor that was open before the change", async () => {
    const { tab, created, first } = await createDivided();
    await openTab("owner").setSectionColor(created.id, first.id, "#123456");
    await expect(tab.update(created, traceInput("x", DIVIDED))).rejects.toThrow(TraceConflictError);
  });

  it("says that a section is missing if a different tab removed it", async () => {
    const { tab, created, first } = await createDivided();
    await openTab("owner").update(created, traceInput("Farm", { paths: [FIELD] }));
    await expect(tab.setSectionColor(created.id, first.id, "#123456")).rejects.toThrow("Section not found");
  });

  it("rejects a color that is not a hex color", async () => {
    const { tab, created, first } = await createDivided();
    await expect(tab.setSectionColor(created.id, first.id, "red")).rejects.toThrow(
      "A color must look like #1a2b3c.",
    );
  });
});

describe("remove", () => {
  it("deletes the trace and its place in the list, and keeps the other traces", async () => {
    const tab = openTab("owner");
    const kept = await tab.create(traceInput("Kept"));
    const deleted = await tab.create(traceInput("Deleted"));
    const group = await tab.createGroup("North");
    for (const { id } of [kept, deleted]) await tab.setGroup(id, group.id);
    await tab.reorder([deleted.id, kept.id]);
    await tab.remove(deleted.id);
    expect(await listNames(tab)).toEqual(["Kept"]);
    expect(await listNames(openTab("owner"))).toEqual(["Kept"]);
    expect(await readDocument(`traces/${deleted.id}`)).toBeUndefined();
    expect(await readDocument("users/owner")).toEqual({ order: [kept.id], groupOf: { [kept.id]: group.id } });
  });

  it("rejects an unknown id", async () => {
    await expect(openTab("owner").remove(MISSING_ID)).rejects.toThrow("Trace not found");
  });
});

describe("summarize", () => {
  it("gives the totals of traces and sections, and ignores an unknown id", async () => {
    const tab = openTab("owner");
    const { id, sections, distanceM, areaAcres } = await tab.create(traceInput("Farm", DIVIDED));
    const sectionId = sections[0]?.id as string;
    const summary = await tab.summarize([id, sectionId, MISSING_ID]);
    expect(summary.count).toBe(2);
    // The section is inside the trace, so it adds nothing to the covered values.
    expect(summary.coveredAcres).toBeCloseTo(areaAcres as number, 9);
    expect(summary.coveredDistanceM).toBeCloseTo(distanceM, 6);
  });
});

describe("groups", () => {
  it("creates, renames, and lists groups by name, ignoring case", async () => {
    const tab = openTab("owner");
    const south = await tab.createGroup("south");
    const east = await tab.createGroup("East");
    const renamed = await tab.renameGroup(east.id, "West");
    expect(renamed).toEqual({ ...east, name: "West" });
    expect(await tab.groups()).toEqual([south, renamed]);
    expect(await openTab("owner").groups()).toEqual([south, renamed]);
  });

  it("moves a trace into a group and out again, and keeps updatedAt", async () => {
    const tab = openTab("owner");
    await seedTrace();
    const [before] = await tab.list();
    const group = await tab.createGroup("North");
    expect(await tab.setGroup(SEEDED_ID, group.id)).toEqual({ ...before, groupId: group.id });
    expect(await openTab("owner").list()).toEqual([{ ...before, groupId: group.id }]);
    expect(await tab.setGroup(SEEDED_ID, null)).toEqual(before);
  });

  it("leaves the traces of a deleted group ungrouped", async () => {
    const tab = openTab("owner");
    await seedTrace();
    const group = await tab.createGroup("North");
    await tab.setGroup(SEEDED_ID, group.id);
    await tab.removeGroup(group.id);
    expect(await tab.groups()).toEqual([]);
    expect(await tab.list()).toMatchObject([{ id: SEEDED_ID, groupId: null }]);
    expect(await readDocument("users/owner")).toEqual({ order: [], groupOf: {} });
  });

  it("rejects an empty name", async () => {
    await expect(openTab("owner").createGroup("")).rejects.toThrow("A name needs 1 to 200 characters.");
  });

  it("rejects an unknown group", async () => {
    const tab = openTab("owner");
    await seedTrace();
    await expect(tab.setGroup(SEEDED_ID, MISSING_ID)).rejects.toThrow("Group not found");
    await expect(tab.renameGroup(MISSING_ID, "x")).rejects.toThrow("Group not found");
    await expect(tab.removeGroup(MISSING_ID)).rejects.toThrow("Group not found");
  });
});

describe("reorder", () => {
  it("saves the order and keeps updatedAt", async () => {
    const tab = openTab("owner");
    const first = await tab.create(traceInput("First"));
    const second = await tab.create(traceInput("Second"));
    await tab.reorder([first.id, second.id]);
    const other = openTab("owner");
    expect(await listByPosition(other)).toEqual([first.id, second.id]);
    expect((await other.get(first.id)).updatedAt).toBe(first.updatedAt);
  });
});

describe("two tabs that change the placement at the same time", () => {
  it("keeps the group change of one tab and the order of the other", async () => {
    const [first, second] = [openTab("owner"), openTab("owner")];
    const a = await first.create(traceInput("A"));
    const b = await first.create(traceInput("B"));
    const group = await first.createGroup("North");
    await second.list();
    // The other change lands between the read and the write of this one.
    beforeNextRequest(COMMIT, () => second.reorder([a.id, b.id]));
    await first.setGroup(b.id, group.id);
    expect(await readDocument("users/owner")).toEqual({
      order: [a.id, b.id],
      groupOf: { [b.id]: group.id },
    });
  });

  it("keeps the place of a trace that only the other tab knows", async () => {
    const [first, second] = [openTab("owner"), openTab("owner")];
    const a = await first.create(traceInput("A"));
    await first.list();
    const b = await second.create(traceInput("B"));
    await second.reorder([a.id, b.id]);
    await first.reorder([a.id]);
    expect(await readDocument("users/owner")).toMatchObject({ order: [a.id, b.id] });
  });
});

describe("shared traces", () => {
  it.each(["owner", "manager", "editor", "reader"])("the %s lists and opens the trace", async (name) => {
    await shareWithEveryRole();
    const tab = openTab(name);
    expect(await listNames(tab)).toEqual(["Seeded"]);
    expect((await tab.get(SEEDED_ID)).paths).toEqual(OPEN);
  });

  it.each(["stranger", "admin"])("the %s does not get the trace", async (name) => {
    await shareWithEveryRole();
    const tab = openTab(name);
    expect(await tab.list()).toEqual([]);
    await expect(tab.get(SEEDED_ID)).rejects.toThrow("Trace not found");
  });

  it("lists a trace once for a person with more than one role", async () => {
    const roles = [emailOf("owner")];
    await seedTrace({ managers: roles, editors: roles, readers: roles });
    expect(await openTab("owner").list()).toHaveLength(1);
  });

  it("finds shared traces for a login address with upper-case letters", async () => {
    await shareWithEveryRole();
    expect(await openTab("reader", { email: "Reader@Example.com" }).list()).toHaveLength(1);
  });

  it.each(["owner", "manager", "editor"])(
    "the %s saves the trace and keeps its access lists",
    async (name) => {
      await shareWithEveryRole();
      await openTab(name).update(SEEDED, traceInput("Changed"));
      expect(await readDocument(`traces/${SEEDED_ID}`)).toMatchObject({
        name: "Changed",
        owner: "owner",
        managers: [emailOf("manager")],
        editors: [emailOf("editor")],
        readers: [emailOf("reader")],
      });
    },
  );

  it("the reader cannot change the trace", async () => {
    await shareWithEveryRole();
    const tab = openTab("reader");
    await expect(tab.update(SEEDED, traceInput("x"))).rejects.toThrow(VIEW_ONLY_MESSAGE);
    await expect(tab.setColor(SEEDED_ID, "#123456")).rejects.toThrow(VIEW_ONLY_MESSAGE);
  });

  it("the editor can change a section color, and the reader cannot", async () => {
    const created = await openTab("owner").create(traceInput("Farm", DIVIDED));
    const sectionId = created.sections[0]?.id as string;
    const stored = (await readDocument(`traces/${created.id}`)) as DocumentData;
    await seedDocument(`traces/${created.id}`, {
      ...stored,
      editors: [emailOf("editor")],
      readers: [emailOf("reader")],
    });
    const reader = openTab("reader");
    await expect(reader.setSectionColor(created.id, sectionId, "#123456")).rejects.toThrow(VIEW_ONLY_MESSAGE);
    const saved = await openTab("editor").setSectionColor(created.id, sectionId, "#123456");
    expect(saved.sections[0]?.color).toBe("#123456");
  });

  it.each(["manager", "editor", "reader"])("the %s cannot delete the trace", async (name) => {
    await shareWithEveryRole();
    await expect(openTab(name).remove(SEEDED_ID)).rejects.toThrow("Only the owner can delete this trace.");
  });

  it("the reader puts the trace in their own group, and the owner does not see it", async () => {
    await shareWithEveryRole();
    const reader = openTab("reader");
    const group = await reader.createGroup("Mine");
    expect(await reader.setGroup(SEEDED_ID, group.id)).toMatchObject({ groupId: group.id });
    expect(await openTab("owner").list()).toMatchObject([{ groupId: null }]);
  });

  it("gives a conflict if a different person saved first", async () => {
    await shareWithEveryRole();
    const [owner, editor] = [openTab("owner"), openTab("editor")];
    await Promise.all([owner.get(SEEDED_ID), editor.get(SEEDED_ID)]);
    await editor.update(SEEDED, traceInput("From editor"));
    await expect(owner.update(SEEDED, traceInput("x"))).rejects.toBeInstanceOf(TraceConflictError);
  });
});

describe("bad documents", () => {
  it("leaves out a damaged trace, lists the others, and describes the damaged one", async () => {
    await seedTrace({ geometry: "not JSON" });
    const tab = openTab("owner");
    await tab.create(traceInput("Good"));
    expect(await listNames(tab)).toEqual(["Good"]);
    expect(tab.damagedTraces()).toEqual([{ id: SEEDED_ID, name: "Seeded", isOwned: true }]);
    await expect(tab.get(SEEDED_ID)).rejects.toThrow("The stored data of this trace is damaged.");
  });

  it("gives no name if the name of the damaged trace is bad", async () => {
    await seedTrace({ name: 5 });
    const tab = openTab("owner");
    await tab.list();
    expect(tab.damagedTraces()).toEqual([{ id: SEEDED_ID, name: null, isOwned: true }]);
  });

  it("lets the owner delete a damaged trace", async () => {
    await seedTrace({ geometry: "not JSON" });
    const tab = openTab("owner");
    await tab.list();
    await tab.remove(SEEDED_ID);
    expect(tab.damagedTraces()).toEqual([]);
    expect(await readDocument(`traces/${SEEDED_ID}`)).toBeUndefined();
  });

  it("does not let an editor delete a damaged trace", async () => {
    await seedTrace({ geometry: "not JSON", editors: [emailOf("editor")] });
    const tab = openTab("editor");
    await tab.list();
    expect(tab.damagedTraces()).toEqual([{ id: SEEDED_ID, name: "Seeded", isOwned: false }]);
    await expect(tab.remove(SEEDED_ID)).rejects.toThrow("Only the owner can delete this trace.");
  });

  it("skips a bad group and shows its traces as ungrouped", async () => {
    await seedTrace();
    await seedDocument("users/owner/groups/bad", { name: 1 });
    await seedDocument("users/owner", { order: [], groupOf: { [SEEDED_ID]: "bad" } });
    const tab = openTab("owner");
    expect(await tab.groups()).toEqual([]);
    expect(await tab.list()).toMatchObject([{ groupId: null }]);
  });

  it("lists the traces if the placement is bad", async () => {
    await seedTrace();
    await seedDocument("users/owner", { order: "x" });
    expect(await listNames(openTab("owner"))).toEqual(["Seeded"]);
  });
});

describe("requests", () => {
  const LOAD_REQUESTS = 3; // traces, placement, groups

  it("loads once for the first list, groups, get, and summarize", async () => {
    await seedTrace();
    const tab = openTab("owner");
    const count = await countRequests(() =>
      Promise.all([tab.list(), tab.groups(), tab.get(SEEDED_ID), tab.summarize([SEEDED_ID])]),
    );
    expect(count).toBe(LOAD_REQUESTS);
  });

  it("sends nothing for repeated calls", async () => {
    await seedTrace();
    const tab = openTab("owner");
    await tab.list();
    const count = await countRequests(async () => {
      for (let i = 0; i < 3; i++) {
        await tab.list();
        await tab.groups();
        await tab.get(SEEDED_ID);
        await tab.summarize([SEEDED_ID]);
      }
    });
    expect(count).toBe(0);
  });

  it("loads the list again after its maximum age and shows the changes of a different tab", async () => {
    const tab = openTab("owner");
    await tab.list();
    await seedTrace();
    passTime(LIST_MAX_AGE_MS + 1);
    expect(await countRequests(() => tab.list())).toBe(LOAD_REQUESTS);
    expect(await listNames(tab)).toEqual(["Seeded"]);
  });

  it("does not parse a document again if its version is the same", async () => {
    await seedTrace();
    const tab = openTab("owner");
    await tab.list();
    await seedTrace({ name: "Same version" });
    passTime(LIST_MAX_AGE_MS + 1);
    expect(await listNames(tab)).toEqual(["Seeded"]);
  });

  it("never loads again for the totals", async () => {
    await seedTrace();
    const tab = openTab("owner");
    await tab.list();
    passTime(LIST_MAX_AGE_MS + 1);
    expect(await countRequests(() => tab.summarize([SEEDED_ID]))).toBe(0);
  });

  it("reads only the opened trace again if it is older than the maximum age", async () => {
    await seedTrace();
    const tab = openTab("owner");
    await tab.list();
    await seedTrace({ name: "Newer", version: 2 });
    passTime(TRACE_MAX_AGE_MS + 1);
    expect(await countRequests(() => tab.get(SEEDED_ID))).toBe(1);
    expect((await tab.get(SEEDED_ID)).name).toBe("Newer");
  });

  it("says that a trace is missing if it was deleted before the open", async () => {
    const [first, second] = [openTab("owner"), openTab("owner")];
    await seedTrace();
    await second.list();
    await first.remove(SEEDED_ID);
    passTime(TRACE_MAX_AGE_MS + 1);
    await expect(second.get(SEEDED_ID)).rejects.toThrow("Trace not found");
  });
});
