import type { Path } from "@map-trace/geo";
import { describe, expect, it } from "vitest";
import { expectClose, FIELD, N, OPEN, S } from "./fixtures.ts";
import { buildNewTrace } from "./save.ts";
import { type SummarizedTrace, summarizeSelection } from "./summary.ts";

// Expected areas and lengths come from one-time PostGIS queries on the same shapes:
//   ST_Area(ST_Union(a, b)::geography, true) / 4046.8564224
//   ST_Length(ST_Union(ST_Boundary(a), ST_Boundary(b))::geography, true)
const POSTGIS_TOLERANCE = 1e-8;
// The field is under 2 acres, so the area error of PostGIS is larger in relation to it.
const POSTGIS_SMALL_AREA_TOLERANCE = 1e-6;

const makeTrace = (id: string, paths: Path[], dividers: Path[] = []): SummarizedTrace => {
  let sectionCount = 0;
  const createId = () => `${id}-section-${++sectionCount}`;
  return { id, ...buildNewTrace({ name: id, paths, dividers }, { usedColors: [], createId }) };
};

const square = (west: number, south: number, east: number, north: number): Path[] => [
  [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ],
];

const summarizeAll = (traces: SummarizedTrace[]) =>
  summarizeSelection(
    traces,
    traces.map((t) => t.id),
  );

describe("summarizeSelection on traces", () => {
  it("gives covered = sum for two rings that do not touch", () => {
    const totals = summarizeAll([
      makeTrace("a", square(-93.1, 44.9, -93.09, 44.91)),
      makeTrace("b", square(-93.05, 44.9, -93.03, 44.92)),
    ]);
    expect(totals.count).toBe(2);
    expectClose(totals.summedAcres, 1084.3116834813984, POSTGIS_TOLERANCE);
    expectClose(totals.coveredAcres, 1084.3116834813984, POSTGIS_TOLERANCE);
    expectClose(totals.distanceM, 11406.146438044903, POSTGIS_TOLERANCE);
    expectClose(totals.coveredDistanceM, 11406.146438044903, POSTGIS_TOLERANCE);
  });

  it("counts a ring inside another ring once", () => {
    const outer = makeTrace("outer", square(-93.1, 44.9, -93.08, 44.92));
    const inner = makeTrace("inner", square(-93.095, 44.905, -93.09, 44.91));
    const totals = summarizeAll([outer, inner]);
    expectClose(totals.coveredAcres, 867.4344574114466, POSTGIS_TOLERANCE);
    expectClose(totals.coveredDistanceM, 9505.043293492095, POSTGIS_TOLERANCE);
    expectClose(totals.summedAcres, (outer.areaAcres as number) + (inner.areaAcres as number));
  });

  it("counts the overlap of two squares once", () => {
    const totals = summarizeAll([
      makeTrace("a", square(-93.1, 44.9, -93.09, 44.91)),
      makeTrace("b", square(-93.095, 44.9, -93.085, 44.91)),
    ]);
    expectClose(totals.coveredAcres, 325.3158394105763, POSTGIS_TOLERANCE);
    expectClose(totals.coveredDistanceM, 6814.507424196683, POSTGIS_TOLERANCE);
  });

  it("counts the overlap of two triangles that cross at new points once", () => {
    const a: Path = [
      [-93.1, 44.9],
      [-93.087, 44.921],
      [-93.11, 44.921],
      [-93.1, 44.9],
    ];
    const b: Path = [
      [-93.095, 44.9],
      [-93.08, 44.913],
      [-93.11, 44.909],
      [-93.095, 44.9],
    ];
    const totals = summarizeAll([makeTrace("a", [a]), makeTrace("b", [b])]);
    expectClose(totals.coveredAcres, 762.4457160012354, POSTGIS_TOLERANCE);
    expectClose(totals.coveredDistanceM, 12658.334171356837, POSTGIS_TOLERANCE);
  });

  it("leaves out a hole that the union encloses", () => {
    const cShape: Path = [
      [-93.1, 44.9],
      [-93.07, 44.9],
      [-93.07, 44.91],
      [-93.09, 44.91],
      [-93.09, 44.92],
      [-93.07, 44.92],
      [-93.07, 44.93],
      [-93.1, 44.93],
      [-93.1, 44.9],
    ];
    const totals = summarizeAll([
      makeTrace("c", [cShape]),
      makeTrace("bar", square(-93.08, 44.9, -93.07, 44.93)),
    ]);
    expectClose(totals.coveredAcres, 1734.7200088927525, POSTGIS_TOLERANCE);
    expectClose(totals.coveredDistanceM, 19009.344098574653, POSTGIS_TOLERANCE);
  });

  it("adds the distance of an open trace but no area", () => {
    const ring = makeTrace("ring", square(-93.1, 44.9, -93.09, 44.91));
    const open = makeTrace("open", OPEN);
    const totals = summarizeAll([ring, open]);
    expect(totals).toMatchObject({ count: 2, summedAcres: ring.areaAcres });
    expectClose(totals.distanceM, ring.distanceM + open.distanceM);
    expectClose(totals.coveredAcres, 216.87722606995186, POSTGIS_TOLERANCE);
  });

  it("gives null areas when no selected trace is closed", () => {
    const open = makeTrace("open", OPEN);
    expect(summarizeAll([open])).toEqual({
      count: 1,
      distanceM: open.distanceM,
      summedAcres: null,
      coveredAcres: null,
      coveredDistanceM: expect.closeTo(2690.839599795184, 4),
    });
  });

  it("measures a path whose points are all in one place as zero", () => {
    const dot = makeTrace("dot", [[S, S]]);
    expect(summarizeAll([dot])).toMatchObject({ count: 1, distanceM: 0, coveredDistanceM: 0 });
  });
});

describe("summarizeSelection on sections", () => {
  const field = makeTrace("field", [FIELD], [[S, N]]);
  const sectionIds = field.sections.map((s) => s.id);

  it("counts the shared fence of two sections once in the covered length", () => {
    const totals = summarizeSelection([field], sectionIds);
    expect(totals.count).toBe(2);
    expectClose(totals.distanceM, 2 * 201.55635261475743, POSTGIS_TOLERANCE);
    expectClose(totals.coveredDistanceM, 336.4919222242759, POSTGIS_TOLERANCE);
    expectClose(totals.coveredAcres, 1.124622200376094, POSTGIS_SMALL_AREA_TOLERANCE);
  });

  it("counts a trace and its sections once in covered length and covered acres", () => {
    const totals = summarizeSelection([field], [field.id, ...sectionIds]);
    expect(totals.count).toBe(3);
    expectClose(totals.coveredDistanceM, 336.4919222242759, POSTGIS_TOLERANCE);
    expectClose(totals.coveredAcres, 1.124622200376094, POSTGIS_SMALL_AREA_TOLERANCE);
    expectClose(totals.summedAcres, 2 * (field.areaAcres as number));
  });

  it("gives the area and the perimeter of one selected section", () => {
    const totals = summarizeSelection([field], sectionIds.slice(0, 1));
    expect(totals.count).toBe(1);
    expectClose(totals.coveredAcres, 0.562311100188047, POSTGIS_SMALL_AREA_TOLERANCE);
    expectClose(totals.coveredDistanceM, 201.55635261475743, POSTGIS_TOLERANCE);
  });
});

describe("selected ids", () => {
  const trace = makeTrace("a", OPEN);

  it("ignores an id that matches nothing", () => {
    expect(summarizeSelection([trace], ["a", "gone"]).count).toBe(1);
    expect(summarizeSelection([trace], ["gone"])).toEqual({
      count: 0,
      distanceM: 0,
      summedAcres: null,
      coveredAcres: null,
      coveredDistanceM: 0,
    });
  });

  const bad: [string, unknown][] = [
    ["no ids", []],
    ["text in place of a list", "a"],
    ["an id that is not text", [1]],
    ["an empty id", [""]],
    ["the same id twice", ["a", "a"]],
    ["1001 ids", Array.from({ length: 1001 }, (_, i) => `t${i}`)],
  ];
  it.each(bad)("rejects %s", (_, ids) => {
    expect(() => summarizeSelection([trace], ids as string[])).toThrow(
      expect.objectContaining({ name: "InvalidTraceError" }),
    );
  });
});
