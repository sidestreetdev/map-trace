import { type LngLat, type Path, pathDistanceM } from "@map-trace/geo";
import { describe, expect, it } from "vitest";
import { CENTER, createCounter, expectClose, FIELD, N, NW, S, SW, W } from "./fixtures.ts";
import type { TraceSaveInput } from "./input.ts";
import { buildNewTrace, buildTraceUpdate, type TraceContent } from "./save.ts";

const IN_WEST: LngLat = [-104.9998, 40.0003];

const createField = (dividers: Path[]) =>
  buildNewTrace({ name: "Farm", paths: [FIELD], dividers }, { usedColors: [], createId: createCounter() });

const updateField = (saved: TraceContent, input: Partial<TraceSaveInput>) =>
  buildTraceUpdate({ name: "Farm", paths: [FIELD], ...input }, { saved, createId: () => "new-id" });

function splitEastWest(trace: TraceContent) {
  const west = trace.sections.find((s) => s.anchor[0] < S[0]);
  const east = trace.sections.find((s) => s.anchor[0] > S[0]);
  if (!west || !east) throw new Error("The trace has no west and east section.");
  return { west, east };
}

describe("sections of a trace", () => {
  it("splits a square by one divider into two sections with the PostGIS area and perimeter", () => {
    const { sections } = createField([[S, N]]);
    expect(sections.map((s) => s.name)).toEqual(["Section 1", "Section 2"]);
    for (const section of sections) {
      // One-time PostGIS queries on each half of FIELD: ST_Area(geom::geography, true) / 4046.8564224, and
      // ST_Perimeter(geom::geography, true). The halves have the same size.
      // The area is small, so the area error of PostGIS is larger here in relation to it.
      expectClose(section.areaAcres, 0.562311100188047, 1e-6);
      expectClose(section.perimeterM, 201.55635261475743, 1e-8);
    }
  });

  it("gives sections whose areas sum to the area of the trace", () => {
    const trace = createField([[S, N]]);
    expectClose(
      trace.sections.reduce((sum, s) => sum + s.areaAcres, 0),
      trace.areaAcres as number,
    );
  });

  it("gives each section the perimeter of its own face, shared divider included", () => {
    const { west } = splitEastWest(createField([[S, N]]));
    expectClose(west.perimeterM, pathDistanceM([SW, S, N, NW, W, SW]));
  });

  it("keeps renamed sections after the divider moves", () => {
    const trace = createField([[S, N]]);
    const { west, east } = splitEastWest(trace);
    const renamed = updateField(trace, {
      dividers: [[S, N]],
      sections: [
        { id: west.id, name: "West hay", anchor: west.anchor },
        { id: east.id, name: "East pasture", anchor: east.anchor },
      ],
    });

    const moved = updateField(renamed, { dividers: [[S, [-104.99955, 40.0003], N]] });

    const names = Object.fromEntries(moved.sections.map((s) => [s.id, s.name]));
    expect(names).toEqual({ [west.id]: "West hay", [east.id]: "East pasture" });
    expect(splitEastWest(moved).west.areaAcres).toBeGreaterThan(west.areaAcres);
  });

  it("keeps the creation order when the input lists the sections in a different order", () => {
    const trace = createField([[S, N]]);
    const reversed = updateField(trace, { dividers: [[S, N]], sections: trace.sections.toReversed() });
    expect(reversed.sections.map((s) => s.id)).toEqual(["id-1", "id-2"]);
  });

  it("puts a new section after the saved ones", () => {
    const trace = createField([[S, CENTER, N]]);
    const { west, east } = splitEastWest(trace);
    const split = updateField(trace, {
      dividers: [
        [S, CENTER, N],
        [W, CENTER],
      ],
      // The middle of the west half is on the new divider, so its anchor moves south.
      sections: [{ ...west, anchor: [-104.9998, 40.0001] }, east],
    });
    expect(split.sections.map((s) => s.id)).toEqual(["id-1", "id-2", "new-id"]);
    expect(split.sections.at(-1)?.name).toBe("Section 3");
  });

  it("merges two sections when a divider goes away and keeps the older name", () => {
    const trace = createField([
      [S, CENTER, N],
      [W, CENTER],
    ]);
    const named = { ...trace, sections: trace.sections.map((s, i) => ({ ...s, name: `Field ${i}` })) };
    const olderWest = named.sections.find((s) => s.anchor[0] < S[0]);

    const merged = updateField(named, { dividers: [[S, CENTER, N]] });

    expect(merged.sections).toHaveLength(2);
    expect(splitEastWest(merged).west).toMatchObject({ id: olderWest?.id, name: olderWest?.name });
  });

  describe("colors", () => {
    const RED = "#ff0000";
    const colorWest = (trace: TraceContent): TraceContent => {
      const { west } = splitEastWest(trace);
      return { ...trace, sections: trace.sections.map((s) => (s === west ? { ...s, color: RED } : s)) };
    };

    it("gives new sections no color of their own", () => {
      expect(createField([[S, N]]).sections.map((s) => s.color)).toEqual([null, null]);
    });

    it("keeps the color when a save renames the section and moves the divider", () => {
      const trace = colorWest(createField([[S, N]]));
      const sections = trace.sections.map(({ id, anchor }) => ({ id, name: "Renamed", anchor }));
      const saved = updateField(trace, { dividers: [[S, [-104.99955, 40.0003], N]], sections });
      const { west, east } = splitEastWest(saved);
      expect([west.color, east.color]).toEqual([RED, null]);
    });

    it("keeps the color of the section that stays after a merge", () => {
      const trace = createField([
        [S, CENTER, N],
        [W, CENTER],
      ]);
      const numbered = {
        ...trace,
        sections: trace.sections.map((s, i) => ({ ...s, color: `#00000${i}` })),
      };
      const olderWest = numbered.sections.find((s) => s.anchor[0] < S[0]);
      const merged = updateField(numbered, { dividers: [[S, CENTER, N]] });
      expect(splitEastWest(merged).west.color).toBe(olderWest?.color);
    });
  });

  it("removes all sections when the last divider goes away", () => {
    const plain = updateField(createField([[S, N]]), { dividers: [] });
    expect(plain).toMatchObject({ sections: [], dividers: [] });
    expectClose(plain.distanceM, pathDistanceM(FIELD));
  });

  it("gives a new face the name from the input", () => {
    const named = updateField(createField([]), {
      dividers: [[S, N]],
      sections: [{ name: "Hay", anchor: IN_WEST }],
    });
    const { west, east } = splitEastWest(named);
    expect(west).toMatchObject({ name: "Hay", anchor: IN_WEST });
    expect(east.name).toBe("Section 1");
  });

  it("drops a new section whose anchor shares a face with an older one", () => {
    const trace = createField([[S, N]]);
    const extra = { name: "Extra", anchor: IN_WEST };
    const updated = updateField(trace, { dividers: [[S, N]], sections: [extra, ...trace.sections] });
    expect(updated.sections).toEqual(trace.sections);
  });

  it("rejects a section id of another trace", () => {
    const sections = [{ id: "other", name: "x", anchor: IN_WEST }];
    expect(() => updateField(createField([[S, N]]), { dividers: [[S, N]], sections })).toThrow(
      "A section id does not belong to this trace.",
    );
  });

  it("rejects a section id that is in the list twice", () => {
    const trace = createField([[S, N]]);
    const { west } = splitEastWest(trace);
    expect(() => updateField(trace, { dividers: [[S, N]], sections: [west, west] })).toThrow(
      "A section id is in the list twice.",
    );
  });
});
