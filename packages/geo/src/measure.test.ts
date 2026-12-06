import { describe, expect, it } from "vitest";
import {
  isRing,
  M2_PER_ACRE,
  measure,
  type Path,
  ringAreaM2,
  ringSelfIntersects,
  segmentDistanceM,
  traceDistanceM,
} from "./measure.ts";

// Expected values come from sources outside this code:
//  - "PostGIS": PostGIS 3.7.0 ST_Distance/ST_Length/ST_Area/ST_Perimeter on
//    geography with use_spheroid=true, computed once on 2026-12-05 and copied here.
//  - "GeographicLib docs": the GeodSolve example at
//    https://geographiclib.sourceforge.io/C++/doc/GeodSolve.1.html
//  - "WGS84 definition": a = 6378137 m, so 1° of equator = a·π/180.

const relClose = (actual: number, expected: number, rel = 1e-9) =>
  expect(Math.abs(actual - expected) / expected).toBeLessThan(rel);

// 40.5 m × 63 m near Boulder, CO, about 1 acre.
const SQUARE_40N: Path = [
  [-105, 40],
  [-104.99925, 40],
  [-104.99925, 40.00057],
  [-105, 40.00057],
  [-105, 40],
];
// A triangle of about 108 acres near St. Paul, MN.
const TRIANGLE_45N: Path = [
  [-93.1, 44.9],
  [-93.09, 44.9],
  [-93.095, 44.91],
  [-93.1, 44.9],
];

describe("segmentDistanceM", () => {
  it("measures 1° of longitude on the equator", () => {
    // WGS84 definition: 6378137·π/180; PostGIS: 111319.49079327
    relClose(segmentDistanceM([0, 0], [1, 0]), 111319.49079327357);
  });

  it("measures 1° of latitude from 0° to 1° (shorter than on the equator: the earth is flattened)", () => {
    // PostGIS: 110574.3885578
    relClose(segmentDistanceM([0, 0], [0, 1]), 110574.3885578);
  });

  it("measures the GeographicLib JFK to LHR example", () => {
    // GeographicLib docs: GeodSolve -i "40.6 -73.8 51.6 -0.5" gives s12 = 5551759.400319
    expect(segmentDistanceM([-73.8, 40.6], [-0.5, 51.6])).toBeCloseTo(5551759.400319, 5);
  });

  it("is zero between a point and itself", () => {
    expect(segmentDistanceM([-93.1, 44.9], [-93.1, 44.9])).toBe(0);
  });
});

describe("traceDistanceM", () => {
  it("adds the lengths of separate paths", () => {
    const paths: Path[] = [
      [
        [-93.1, 44.9],
        [-93.09, 44.9],
      ],
      [
        [-93.08, 44.9],
        [-93.08, 44.91],
        [-93.07, 44.91],
      ],
    ];
    // PostGIS: ST_Length of the same MULTILINESTRING = 2690.839599795184
    relClose(traceDistanceM(paths), 2690.839599795184);
  });

  it("is the ring perimeter for a closed ring", () => {
    // PostGIS: ST_Perimeter = 3148.5842317937613
    relClose(traceDistanceM([TRIANGLE_45N]), 3148.5842317937613);
  });

  it("is zero for a trace with no segments", () => {
    expect(traceDistanceM([])).toBe(0);
    expect(traceDistanceM([[[-93.1, 44.9]]])).toBe(0);
  });
});

describe("ringAreaM2", () => {
  it("measures a 1° × 1° cell on the equator", () => {
    // PostGIS: 12308778361.469454
    relClose(
      ringAreaM2([
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        [0, 0],
      ]),
      12308778361.469454,
    );
  });

  it("measures a field-sized square near 40°N", () => {
    // PostGIS: 4053.3996379971504
    relClose(ringAreaM2(SQUARE_40N), 4053.3996379971504);
  });

  it("gives the same positive area for clockwise and counterclockwise rings", () => {
    const reversed = [...TRIANGLE_45N].reverse();
    // PostGIS: 438868.734708786
    relClose(ringAreaM2(TRIANGLE_45N), 438868.734708786);
    relClose(ringAreaM2(reversed), 438868.734708786);
  });
});

describe("isRing (closed-ring rules 1-3)", () => {
  it("accepts one path whose last point equals its first", () => {
    expect(isRing([TRIANGLE_45N])).toBe(true);
  });

  it("rejects two paths, even if each one is closed", () => {
    expect(isRing([TRIANGLE_45N, SQUARE_40N])).toBe(false);
  });

  it("rejects two paths that touch end to end", () => {
    const a: Path = [
      [0, 0],
      [1, 0],
      [1, 1],
    ];
    const b: Path = [
      [1, 1],
      [0, 1],
      [0, 0],
    ];
    expect(isRing([a, b])).toBe(false);
  });

  it("rejects a path whose last point only comes near the first", () => {
    const almost: Path = [...TRIANGLE_45N.slice(0, -1), [-93.1, 44.900000001]];
    expect(isRing([almost])).toBe(false);
  });

  it("rejects a closed path with fewer than 3 distinct corners", () => {
    const backAndForth: Path = [
      [0, 0],
      [1, 0],
      [0, 0],
    ];
    const repeated: Path = [
      [0, 0],
      [1, 0],
      [1, 0],
      [0, 0],
    ];
    expect(isRing([backAndForth])).toBe(false);
    expect(isRing([repeated])).toBe(false);
  });

  it("rejects an empty trace", () => {
    expect(isRing([])).toBe(false);
  });
});

describe("ringSelfIntersects", () => {
  it("is false for a simple square", () => {
    expect(ringSelfIntersects(SQUARE_40N)).toBe(false);
  });

  it("is true for a bow-tie", () => {
    const bowTie: Path = [
      [0, 0],
      [1, 1],
      [1, 0],
      [0, 1],
      [0, 0],
    ];
    expect(ringSelfIntersects(bowTie)).toBe(true);
  });

  it("is true when a corner touches a non-neighbor edge", () => {
    // Corner (1,0) lies on the first edge, from (0,0) to (2,0).
    const pinched: Path = [
      [0, 0],
      [2, 0],
      [2, 2],
      [1, 0],
      [0, 2],
      [0, 0],
    ];
    expect(ringSelfIntersects(pinched)).toBe(true);
  });
});

describe("measure", () => {
  it("gives only distance for non-connecting segments", () => {
    const m = measure([
      [
        [-93.1, 44.9],
        [-93.09, 44.9],
      ],
      [
        [-93.08, 44.9],
        [-93.08, 44.91],
      ],
    ]);
    expect(m.kind).toBe("open");
    expect(m.areaAcres).toBeNull();
    expect(m.distanceM).toBeGreaterThan(0);
  });

  it("gives distance and acres for a closed ring", () => {
    const m = measure([SQUARE_40N]);
    expect(m.kind).toBe("closed");
    // PostGIS: 254.66974029286524 m perimeter, 4053.3996379971504 m² area
    relClose(m.distanceM, 254.66974029286524);
    relClose(m.areaAcres as number, 4053.3996379971504 / 4046.8564224);
    expect(m.areaAcres).toBeCloseTo(1.0016, 4);
  });

  it("flags a self-crossing ring and gives no area", () => {
    const m = measure([
      [
        [0, 0],
        [1, 1],
        [1, 0],
        [0, 1],
        [0, 0],
      ],
    ]);
    expect(m.kind).toBe("self-intersecting");
    expect(m.areaAcres).toBeNull();
  });

  it("uses the international acre", () => {
    // NIST: 1 acre = 4046.856 422 4 m² exactly (international foot).
    expect(M2_PER_ACRE).toBe(4046.8564224);
  });
});
