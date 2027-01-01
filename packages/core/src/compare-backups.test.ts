import { describe, expect, it } from "vitest";
import type { Backup, BackupTrace } from "./backup.ts";
import { compareBackups } from "./compare-backups.ts";
import { CENTER, FIELD, OPEN } from "./fixtures.ts";

const DATES = { createdAt: "2024-05-01T12:00:00.000Z", updatedAt: "2024-05-02T12:00:00.000Z" };
const fence: BackupTrace = {
  ...DATES,
  id: "fence",
  name: "Fence",
  color: "#facc15",
  groupId: "farm",
  distanceM: 100,
  areaAcres: null,
  paths: OPEN,
  dividers: [],
  sections: [],
};
const field: BackupTrace = {
  ...fence,
  id: "field",
  name: "Field",
  createdAt: "2024-04-01T12:00:00.000Z",
  groupId: null,
  areaAcres: 1,
  paths: [FIELD],
  sections: [{ name: "North", color: null, anchor: CENTER, areaAcres: 1, perimeterM: 270 }],
};
const OLD: Backup = {
  exportedAt: DATES.updatedAt,
  groups: [
    { id: "farm", name: "Farm", createdAt: "2024-01-01T00:00:00.000Z" },
    { id: "town", name: "Town", createdAt: "2024-01-02T00:00:00.000Z" },
  ],
  traces: [fence, field],
};
const withTraces = (...traces: BackupTrace[]): Backup => ({ ...OLD, traces });
const [north] = field.sections as [BackupTrace["sections"][number]];

describe("compareBackups", () => {
  it("finds no difference in the same data", () => {
    expect(compareBackups(OLD, structuredClone(OLD))).toEqual([]);
  });

  it("accepts a very small difference of the lengths and areas", () => {
    const almost = { ...field, distanceM: 100.00001, areaAcres: 1.0000001 };
    expect(compareBackups(OLD, withTraces(fence, almost))).toEqual([]);
  });

  it("accepts a different id, because an import into a second account changes it", () => {
    expect(compareBackups(OLD, withTraces({ ...fence, id: "other" }, field))).toEqual([]);
  });

  it.each<[Partial<BackupTrace>, string]>([
    [{ name: "Lot" }, "name: Field -> Lot"],
    [{ color: "#22d3ee" }, "color: #facc15 -> #22d3ee"],
    [{ createdAt: DATES.updatedAt }, "createdAt: "],
    [{ updatedAt: DATES.createdAt }, "updatedAt: "],
    [{ paths: OPEN }, "paths: the points are different"],
    [{ dividers: OPEN }, "dividers: the points are different"],
    [{ distanceM: 100.01 }, "length in meters: 100 -> 100.01"],
    [{ areaAcres: null }, "area in acres: 1 -> none"],
    [{ groupId: "town" }, "group: none -> Town"],
    [{ sections: [] }, "sections: North -> none"],
    [{ sections: [{ ...north, name: "South" }] }, "sections: North -> South"],
    [
      { sections: [{ ...north, color: "#22d3ee" }] },
      'section "North" color: the color of the trace -> #22d3ee',
    ],
    [{ sections: [{ ...north, anchor: [0, 0] }] }, 'section "North" anchor: '],
    [{ sections: [{ ...north, areaAcres: 1.1 }] }, 'section "North" area in acres: 1 -> 1.1'],
    [{ sections: [{ ...north, perimeterM: 271 }] }, 'section "North" perimeter in meters: 270 -> 271'],
  ])("reports %j", (changes, expected) => {
    const lines = compareBackups(OLD, withTraces(fence, { ...field, ...changes }));
    expect(lines).toEqual([expect.stringContaining(`Trace "Field": ${expected}`)]);
  });

  it("reports each trace that is in a different place of the custom order", () => {
    expect(compareBackups(OLD, withTraces(field, fence))).toEqual([
      'Trace "Fence": place in the custom order: 1 -> 2',
      'Trace "Field": place in the custom order: 2 -> 1',
    ]);
  });

  it("reports a missing and an extra trace, and no wrong order", () => {
    const extra = { ...fence, id: "new", name: "New", createdAt: "2026-01-01T00:00:00.000Z" };
    expect(compareBackups(OLD, withTraces(extra, field))).toEqual([
      'Trace "Fence": only in the old file',
      'Trace "New": only in the new file',
    ]);
  });

  it("reports the differences of the groups", () => {
    const groups = [
      { id: "farm", name: "Ranch", createdAt: "2024-01-01T00:00:00.000Z" },
      { id: "lake", name: "Lake", createdAt: "2025-01-01T00:00:00.000Z" },
    ];
    expect(compareBackups(OLD, { ...OLD, groups })).toEqual([
      'Group "Town": only in the old file',
      'Group "Lake": only in the new file',
      'Group "Farm": name: Farm -> Ranch',
    ]);
  });
});
