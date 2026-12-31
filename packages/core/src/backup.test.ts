import { describe, expect, it } from "vitest";
import { buildBackup, InvalidBackupError, MAX_BACKUP_TRACES, parseBackup, toBackupText } from "./backup.ts";
import { CENTER, FIELD, N, OPEN, S } from "./fixtures.ts";
import { buildNewTrace } from "./save.ts";
import type { Trace } from "./types.ts";

const GROUP_ID = "00000000-0000-4000-8000-0000000000aa";
const GROUP = { id: GROUP_ID, name: "Farm", createdAt: "2024-01-01T00:00:00.000Z" };
const traceId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const EXPORTED_AT = new Date("2026-12-30T10:00:00Z");

const trace = (n: number, changes: Partial<Trace> = {}): Trace => ({
  ...buildNewTrace({ name: `Trace ${n}`, paths: OPEN }, { usedColors: [] }),
  id: traceId(n),
  groupId: null,
  position: n,
  createdAt: "2024-05-01T12:00:00.000Z",
  updatedAt: "2024-05-02T12:00:00.000Z",
  ...changes,
});
const dividedTrace = (n: number) =>
  trace(n, {
    ...buildNewTrace({ name: "Divided", paths: [FIELD], dividers: [[S, CENTER, N]] }, { usedColors: [] }),
    groupId: GROUP_ID,
  });
const exportText = (traces: Trace[], groups = [GROUP]) =>
  toBackupText(buildBackup({ traces, groups }, EXPORTED_AT));

/** The text of a valid backup with two traces, after `change` changes its data. */
// biome-ignore lint/suspicious/noExplicitAny: a test writes values with wrong types.
function changedText(change: (file: any) => void): string {
  const file = JSON.parse(exportText([trace(1), dividedTrace(2)]));
  change(file);
  return JSON.stringify(file);
}

function findProblems(text: string): string[] {
  try {
    parseBackup(text);
    return [];
  } catch (err) {
    if (err instanceof InvalidBackupError) return err.problems;
    throw err;
  }
}

describe("export and parse", () => {
  it("gives the same groups and traces back", () => {
    const divided = dividedTrace(1);
    const [parsed] = parseBackup(exportText([divided])).traces;
    expect(parsed).toMatchObject({
      name: "Divided",
      groupId: GROUP_ID,
      paths: [FIELD],
      dividers: [[S, CENTER, N]],
      createdAt: divided.createdAt,
      updatedAt: divided.updatedAt,
    });
    expect(parsed?.sections.map((s) => [s.name, s.anchor])).toEqual(
      divided.sections.map((s) => [s.name, s.anchor]),
    );
    expect(parseBackup(exportText([divided])).groups).toEqual([GROUP]);
  });

  it("lists the traces in the custom order", () => {
    const text = exportText([trace(1, { position: 5 }), trace(2, { position: -1 })]);
    expect(parseBackup(text).traces.map((t) => t.id)).toEqual([traceId(2), traceId(1)]);
  });

  it("exports a trace of a group that does not exist any more as ungrouped", () => {
    expect(parseBackup(exportText([dividedTrace(1)], [])).traces[0]?.groupId).toBeNull();
  });

  it("does not export more traces than an import accepts", () => {
    const traces = Array.from({ length: MAX_BACKUP_TRACES + 1 }, (_, n) => trace(n));
    expect(() => exportText(traces)).toThrow("more than 5000 traces");
  });
});

describe("a bad file", () => {
  it.each([
    ["cut text", exportText([trace(1)]).slice(0, -5), "not complete"],
    ["other JSON", '{"type":"FeatureCollection"}', "not a map-trace backup"],
    ["a JSON list", "[]", "not a map-trace backup"],
    ["a newer version", changedText((f) => (f.formatVersion = 2)), "different format version"],
    ["no traces", changedText((f) => delete f.traces), "no list of traces or groups"],
    ["too much text", " ".repeat(20_000_001), "larger than 20 MB"],
    ["too many traces", changedText((f) => (f.traces = Array(5001).fill(0))), "more than 5000 traces"],
  ])("is rejected with one clear message: %s", (_, text, message) => {
    expect(findProblems(text)).toEqual([expect.stringContaining(message)]);
  });

  it.each<[string, (trace: Record<string, unknown>) => void, string]>([
    ["name", (t) => (t.name = "x".repeat(201)), "A name needs 1 to 200 characters"],
    ["id", (t) => (t.id = "../users/a"), "The id is not valid"],
    ["double id", (t) => (t.id = traceId(2)), "Its id is in the file twice"],
    ["color", (t) => (t.color = 'red" onload="'), "A color must look like"],
    ["group", (t) => (t.groupId = traceId(9)), "Its group is not in the file"],
    ["createdAt", (t) => (t.createdAt = "yesterday"), '"createdAt" must be a date'],
    ["updatedAt", (t) => (t.updatedAt = "2024-13-01T00:00:00.000Z"), '"updatedAt" must be a date'],
    ["paths", (t) => (t.paths = []), "A trace needs 1 to 500 paths"],
    [
      "a point",
      (t) =>
        (t.paths = [
          [
            [0, 0],
            [0, 91],
          ],
        ]),
      "A point needs a longitude",
    ],
    ["dividers", (t) => (t.dividers = null), "at most 500 dividers"],
    ["length", (t) => (t.distanceM = "5"), '"distanceM" must be a number'],
    ["area", (t) => (t.areaAcres = -1), '"areaAcres" must be a number'],
    ["sections", (t) => (t.sections = {}), "no list of sections"],
    ["a section", (t) => (t.sections = [{ name: "A" }]), "Section 1 has no valid anchor"],
  ])("names the trace with a bad field: %s", (_, change, message) => {
    const problems = findProblems(changedText((f) => change(f.traces[0])));
    expect(problems).toEqual([expect.stringContaining(message)]);
    expect(problems[0]).toMatch(/^Trace "/);
  });

  it("shows the problems of all groups and traces at once", () => {
    const text = changedText((f) => {
      f.groups[0].name = "";
      f.traces[0].color = 5;
      f.traces[0].createdAt = null;
      f.traces[1] = "text";
    });
    expect(findProblems(text)).toEqual([
      expect.stringMatching(/^Group 1: A name/),
      expect.stringMatching(/^Trace "Trace 1": "createdAt"/),
      expect.stringMatching(/^Trace "Trace 1": A color/),
      expect.stringMatching(/^Trace 2: It must be an object/),
    ]);
  });

  it("limits the number of listed problems", () => {
    const problems = findProblems(changedText((f) => (f.traces = Array(100).fill(0))));
    expect(problems).toHaveLength(21);
    expect(problems.at(-1)).toBe("The file has 80 more problems.");
  });
});
