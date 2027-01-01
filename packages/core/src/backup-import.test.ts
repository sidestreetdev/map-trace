import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { type BackupSection, type BackupTrace, InvalidBackupError } from "./backup.ts";
import { changedText, dividedTrace, EXPORTED_AT, exportText, GROUP, trace } from "./backup-fixtures.ts";
import { readTraceImport } from "./backup-import.ts";
import { FIELD, W } from "./fixtures.ts";

const MINUTE_MS = 60_000;
const NOW = EXPORTED_AT.getTime();
const read = (text: string) => readTraceImport(text, { now: NOW });

function findProblems(text: string): string[] {
  try {
    read(text);
    return [];
  } catch (err) {
    if (err instanceof InvalidBackupError) return err.problems;
    throw err;
  }
}

describe("readTraceImport", () => {
  it("gives the content of the exported traces, in the custom order", () => {
    const divided = dividedTrace(1, { position: 2 });
    const line = trace(2, { position: 1, color: "#123456" });
    const data = read(exportText([divided, line]));
    expect(data.groups).toEqual([GROUP]);
    expect(data.traces.map((t) => [t.id, t.groupId, t.createdAt, t.updatedAt])).toEqual([
      [line.id, null, line.createdAt, line.updatedAt],
      [divided.id, GROUP.id, divided.createdAt, divided.updatedAt],
    ]);
    expect(data.traces[0]?.content).toMatchObject({ name: "Trace 2", color: "#123456", paths: line.paths });
    const { paths, dividers, distanceM, areaAcres } = divided;
    expect(data.traces[1]?.content).toMatchObject({ paths, dividers, distanceM, areaAcres, isClosed: true });
  });

  it("keeps the order, names, colors, and anchors of the sections", () => {
    const sections = dividedTrace(1)
      .sections.map((s, i) => ({ ...s, name: `Field ${i}`, color: i === 0 ? "#123456" : null }))
      .reverse();
    const [imported] = read(exportText([dividedTrace(1, { sections })])).traces;
    expect(imported?.content.sections.map(({ id: _, ...s }) => s)).toEqual(
      sections.map(({ id: _, ...s }) => s),
    );
  });

  it("calculates the lengths and areas again, and ignores the numbers in the file", () => {
    const text = changedText((f) => {
      f.traces[1].distanceM = 1;
      f.traces[1].areaAcres = 1;
      f.traces[1].sections[0].areaAcres = 1;
    });
    const expected = dividedTrace(2);
    const content = read(text).traces[1]?.content;
    expect(content).toMatchObject({ distanceM: expected.distanceM, areaAcres: expected.areaAcres });
    expect(content?.sections[0]?.areaAcres).toBe(expected.sections[0]?.areaAcres);
  });

  it("does not copy unknown fields, such as an owner", () => {
    const text = changedText((f) => {
      f.traces[0].owner = "somebody";
      f.traces[0].managers = ["other@example.com"];
    });
    const [imported] = read(text).traces;
    expect(JSON.stringify(imported)).not.toMatch(/owner|managers|somebody/);
  });

  it("shows the problems of the shape, the geometry, and the dates at once", () => {
    const text = changedText((f) => {
      f.groups[0].createdAt = "2999-01-01T00:00:00.000Z";
      f.traces[0].color = "red";
      f.traces[1].dividers = [[W, [-104, 41]]];
      f.traces[1].updatedAt = "2020-01-01T00:00:00.000Z";
    });
    expect(findProblems(text)).toEqual([
      expect.stringMatching(/^Trace "Trace 1": A color/),
      'Group "Farm": It has a date in the future.',
      'Trace "Divided": It was changed before it was created.',
      expect.stringMatching(/^Trace "Divided": ./),
    ]);
  });

  it.each([
    ["a missing section", (sections: unknown[]) => sections.pop()],
    // biome-ignore lint/suspicious/noExplicitAny: the data comes from JSON.
    ["two sections in one area", (sections: any[]) => (sections[1].anchor = sections[0].anchor)],
    // biome-ignore lint/suspicious/noExplicitAny: the data comes from JSON.
    ["a section outside of the ring", (sections: any[]) => (sections[0].anchor = [0, 0])],
  ])("rejects %s", (_, change) => {
    expect(findProblems(changedText((f) => change(f.traces[1].sections)))).toEqual([
      'Trace "Divided": The sections do not match the dividers.',
    ]);
  });

  it("rejects a name that the rules do not accept", () => {
    const name = "🌾".repeat(101);
    const text = exportText([trace(1, { name })], [{ ...GROUP, name }]);
    expect(findProblems(text)).toEqual([
      expect.stringMatching(/^Group .* Its name is too long/),
      expect.stringMatching(/^Trace .* Its name is too long/),
    ]);
  });

  it("rejects a ring that crosses itself", () => {
    const [a, b, c, d] = [FIELD[0], FIELD[2], FIELD[4], FIELD[6]];
    const text = exportText([trace(1, { paths: [[a, c, b, d, a]] as never })]);
    expect(findProblems(text)).toEqual(['Trace "Trace 1": Ring crosses itself']);
  });

  it("permits a small clock difference", () => {
    const inFuture = (minutes: number) => {
      const updatedAt = new Date(NOW + minutes * MINUTE_MS).toISOString();
      return findProblems(exportText([trace(1, { updatedAt })]));
    };
    expect(inFuture(4)).toEqual([]);
    expect(inFuture(6)).toEqual(['Trace "Trace 1": It has a date in the future.']);
  });

  it("rejects a trace that is too large for one document", () => {
    // A path has at most 10,000 points, but a trace can have many paths.
    const path = Array.from({ length: 5000 }, (_, i) => [-93 - i / 7e6, 44 + i / 7e6]);
    const paths = Array(6).fill(path);
    const large = { ...trace(1), paths };
    expect(findProblems(exportText([large, trace(2)]))).toEqual([
      'Trace "Trace 1": It has too many points for one trace.',
    ]);
  });
});

// The first version of the app kept the traces in PostGIS and had no login. It is gone, but users still have its
// files. It exported this one from made-up traces. Some are from before the colors, groups, and sections, and some
// have sections that PostGIS calculated.
describe("a file of the first version of the app", () => {
  const OLD_APP_FILE = readFileSync(path.join(import.meta.dirname, "old-app-backup.json"), "utf8");
  const NOW_AFTER_EXPORT = Date.parse("2027-01-02T00:00:00Z");
  const readOldFile = (text: string) => readTraceImport(text, { now: NOW_AFTER_EXPORT }).traces;
  const inFile = JSON.parse(OLD_APP_FILE).traces as BackupTrace[];

  it("keeps the dates, points, and sections of each trace", () => {
    const imported = readOldFile(OLD_APP_FILE).map(({ content, ...trace }) => ({
      ...trace,
      name: content.name,
      color: content.color,
      paths: content.paths,
      dividers: content.dividers,
      sections: content.sections.map(({ name, color, anchor }) => ({ name, color, anchor })),
    }));
    expect(imported).toEqual(
      inFile.map(({ distanceM: _, areaAcres: __, sections, ...trace }) => ({
        ...trace,
        sections: sections.map(({ name, color, anchor }) => ({ name, color, anchor })),
      })),
    );
  });

  it("gives the lengths and areas that the old app calculated", () => {
    const isDivided = (name: string) => name === "Divided";
    const saved = inFile.find((t) => isDivided(t.name));
    const content = readOldFile(OLD_APP_FILE).find((t) => isDivided(t.content.name))?.content;
    expect(content?.distanceM).toBeCloseTo(saved?.distanceM as number, 6);
    expect(content?.areaAcres).toBeCloseTo(saved?.areaAcres as number, 6);
  });

  it("is readable in format version 1, which has no section colors", () => {
    const file = JSON.parse(OLD_APP_FILE);
    file.formatVersion = 1;
    for (const { sections } of file.traces as { sections: Partial<BackupSection>[] }[]) {
      for (const section of sections) delete section.color;
    }
    const colors = readOldFile(JSON.stringify(file)).flatMap((t) => t.content.sections.map((s) => s.color));
    expect(colors).toEqual([null, null, null, null]);
  });
});
