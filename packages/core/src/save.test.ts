import type { LngLat, Path } from "@map-trace/geo";
import { describe, expect, it } from "vitest";
import { PALETTE } from "./color.ts";
import { CENTER, createCounter, E, expectClose, FIELD, N, OPEN, S, TRIANGLE, W } from "./fixtures.ts";
import { InvalidTraceError, type TraceSaveInput } from "./input.ts";
import { buildNewTrace, buildTraceUpdate } from "./save.ts";

// PostGIS 3 geography math agrees with GeographicLib to better than this at field scale.
const POSTGIS_TOLERANCE = 1e-8;

const build = (input: Partial<TraceSaveInput>, usedColors: string[] = []) =>
  buildNewTrace({ name: "Farm", paths: OPEN, ...input }, { usedColors, createId: createCounter() });

const pathOf = (length: number): Path => Array.from({ length }, (_, i): LngLat => [-93 + i * 1e-6, 45]);

describe("buildNewTrace", () => {
  it("gives an open trace no area and the PostGIS length", () => {
    const trace = build({ paths: OPEN });
    expect(trace).toMatchObject({
      isClosed: false,
      areaAcres: null,
      paths: OPEN,
      dividers: [],
      sections: [],
    });
    // One-time PostGIS query: ST_Length(geom::geography, true) of OPEN.
    expectClose(trace.distanceM, 2690.839599795184, POSTGIS_TOLERANCE);
  });

  it("gives a closed trace the PostGIS length and area", () => {
    const trace = build({ paths: TRIANGLE });
    expect(trace.isClosed).toBe(true);
    // One-time PostGIS queries on TRIANGLE: ST_Perimeter(geom::geography, true), and
    // ST_Area(geom::geography, true) / 4046.8564224.
    expectClose(trace.distanceM, 3148.5842317937613, POSTGIS_TOLERANCE);
    expectClose(trace.areaAcres, 108.44682610422674, POSTGIS_TOLERANCE);
  });

  it("counts a divider once in the length", () => {
    // One-time PostGIS query: ST_Length of the union of the two halves of FIELD, which is FIELD plus the divider.
    expectClose(
      build({ paths: [FIELD], dividers: [[S, N]] }).distanceM,
      336.4919222242759,
      POSTGIS_TOLERANCE,
    );
  });

  it("rejects a ring that crosses itself", () => {
    const bowTie: Path[] = [
      [
        [0, 0],
        [1, 1],
        [1, 0],
        [0, 1],
        [0, 0],
      ],
    ];
    expect(() => build({ paths: bowTie })).toThrow(new InvalidTraceError("Ring crosses itself"));
  });

  it("stores a given color in lowercase", () => {
    expect(build({ color: "#AbCdEf" }).color).toBe("#abcdef");
  });

  it("gives each new trace a different palette color while the palette lasts", () => {
    const colors: string[] = [];
    for (const _ of PALETTE) colors.push(build({}, colors).color);
    expect(new Set(colors)).toEqual(new Set(PALETTE));
  });
});

describe("input limits", () => {
  const accepted: [string, Partial<TraceSaveInput>][] = [
    ["a name of 200 characters", { name: "a".repeat(200) }],
    ["a name of 200 characters that each need two UTF-16 units", { name: "🌾".repeat(200) }],
    ["500 paths", { paths: Array.from({ length: 500 }, () => pathOf(2)) }],
    ["a path of 10000 points", { paths: [pathOf(10_000)] }],
    [
      "points at the ends of the ranges",
      {
        paths: [
          [
            [-180, -90],
            [180, 90],
          ],
        ],
      },
    ],
  ];
  it.each(accepted)("accepts %s", (_, input) => {
    expect(() => build(input)).not.toThrow();
  });

  const section = { name: "Hay", anchor: CENTER };
  const rejected: [string, object, string][] = [
    ["an empty name", { name: "" }, "A name needs"],
    ["a name of 201 characters", { name: "a".repeat(201) }, "A name needs"],
    ["no paths", { paths: [] }, "A trace needs"],
    ["501 paths", { paths: Array.from({ length: 501 }, () => pathOf(2)) }, "A trace needs"],
    ["a path with one point", { paths: [pathOf(1)] }, "A path needs"],
    ["a path of 10001 points", { paths: [pathOf(10_001)] }, "A path needs"],
    ["a longitude out of range", { paths: [[[-200, 44.9], W]] }, "A point needs"],
    ["a latitude out of range", { paths: [[[-93.1, 95], W]] }, "A point needs"],
    ["a coordinate that is not a number", { paths: [[[Number.NaN, 45], W]] }, "A point needs"],
    ["a point with three numbers", { paths: [[[-93, 45, 1], W]] }, "A point needs"],
    ["501 dividers", { dividers: Array.from({ length: 501 }, () => [S, N]) }, "at most 500 dividers"],
    ["a divider of 10001 points", { dividers: [pathOf(10_001)] }, "A divider can have"],
    ["1001 sections", { sections: Array.from({ length: 1001 }, () => section) }, "at most 1000 sections"],
    ["a section with no name", { sections: [{ ...section, name: "" }] }, "A name needs"],
    ["a section anchor out of range", { sections: [{ ...section, anchor: [0, 91] }] }, "A point needs"],
    ...["red", "#12345", "#1234567", "123456", "#gggggg", ""].map((color): [string, object, string] => [
      `the color "${color}"`,
      { color },
      "A color must",
    ]),
  ];
  it.each(rejected)("rejects %s", (_, input, message) => {
    expect(() => build(input)).toThrow(InvalidTraceError);
    expect(() => build(input)).toThrow(message);
  });
});

describe("divider rules", () => {
  const island: Path[] = [
    [
      [-104.9998, 40.0002],
      [-104.9994, 40.0002],
    ],
    [
      [-104.9994, 40.0002],
      [-104.9996, 40.0004],
    ],
    [
      [-104.9996, 40.0004],
      [-104.9998, 40.0002],
    ],
  ];
  const cases: [string, Path[], string][] = [
    [
      "an end that touches nothing",
      [[S, CENTER]],
      "A divider end must touch the boundary or another divider.",
    ],
    [
      "an end on an edge but not on a vertex",
      [[[-104.9997, 40], N]],
      "A divider end must touch the boundary or another divider.",
    ],
    [
      "a bend outside the ring",
      [[S, [-104.9996, 39.9999], N]],
      "A divider point is outside the boundary or on it. Only divider ends touch the boundary.",
    ],
    [
      "two dividers that cross without a shared vertex",
      [
        [S, N],
        [W, E],
      ],
      "Dividers cross. End one divider on the other.",
    ],
    ["an island of dividers", island, "Divider must connect to the boundary."],
    ["a divider with one point", [[S]], "A divider needs at least 2 points."],
  ];
  it.each(cases)("rejects %s", (_, dividers, message) => {
    expect(() => build({ paths: [FIELD], dividers })).toThrow(new InvalidTraceError(message));
  });

  it("rejects a divider on an open trace", () => {
    expect(() => build({ paths: [[S, N]], dividers: [[S, N]] })).toThrow("Dividers need a closed boundary.");
  });
});

describe("buildTraceUpdate", () => {
  const saved = { color: "#111111", sections: [] };

  it("keeps the color when the input has none", () => {
    expect(buildTraceUpdate({ name: "d", paths: TRIANGLE }, { saved }).color).toBe("#111111");
  });

  it("changes the color when the input has one", () => {
    const input = { name: "d", color: "#22222A", paths: TRIANGLE };
    expect(buildTraceUpdate(input, { saved }).color).toBe("#22222a");
  });

  it("measures the new geometry", () => {
    const opened = buildTraceUpdate({ name: "d", paths: OPEN }, { saved });
    expect(opened).toMatchObject({ isClosed: false, areaAcres: null });
  });

  it("rejects bad input", () => {
    expect(() => buildTraceUpdate({ name: "", paths: OPEN }, { saved })).toThrow(InvalidTraceError);
  });
});
