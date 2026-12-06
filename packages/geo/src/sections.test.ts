import { describe, expect, it } from "vitest";
import { type LngLat, type Path, ringAreaM2 } from "./measure.ts";
import {
  computeFaces,
  DividerProblem,
  findDividerProblem,
  isStrictlyInsideRing,
  nextSectionName,
  pickFaceOwners,
  pointInside,
} from "./sections.ts";

// A square near Boulder, CO, about 63 m on a side, with the middle of each side as a vertex too.
const SW: LngLat = [-105, 40];
const S: LngLat = [-104.9996, 40];
const SE: LngLat = [-104.9992, 40];
const E: LngLat = [-104.9992, 40.0003];
const NE: LngLat = [-104.9992, 40.0006];
const N: LngLat = [-104.9996, 40.0006];
const NW: LngLat = [-105, 40.0006];
const W: LngLat = [-105, 40.0003];
const RING: Path = [SW, S, SE, E, NE, N, NW, W, SW];
const CENTER: LngLat = [-104.9996, 40.0003];

const sumAreas = (faces: Path[]) => faces.reduce((sum, f) => sum + ringAreaM2(f), 0);
const relClose = (actual: number, expected: number) =>
  expect(Math.abs(actual - expected) / expected).toBeLessThan(1e-9);

describe("findDividerProblem", () => {
  it("accepts a divider from the middle of one side to the middle of the other side", () => {
    expect(findDividerProblem(RING, [[S, N]])).toBeNull();
  });

  it("accepts a divider that ends on a vertex of another divider", () => {
    expect(
      findDividerProblem(RING, [
        [S, CENTER, N],
        [W, CENTER],
      ]),
    ).toBeNull();
  });

  it("accepts two dividers that cross at a vertex they share", () => {
    expect(
      findDividerProblem(RING, [
        [S, CENTER, N],
        [W, CENTER, E],
      ]),
    ).toBeNull();
  });

  it("needs a closed ring", () => {
    expect(findDividerProblem(null, [[S, N]])).toBe(DividerProblem.NeedsClosedRing);
  });

  it("rejects a divider with one point", () => {
    expect(findDividerProblem(RING, [[S]])).toBe(DividerProblem.TooShort);
  });

  it("rejects a divider with the same point twice in a row", () => {
    expect(findDividerProblem(RING, [[S, CENTER, CENTER, N]])).toBe(DividerProblem.RepeatedPoint);
  });

  it("rejects a divider whose ends are the same point", () => {
    expect(findDividerProblem(RING, [[S, CENTER, [-104.9994, 40.0002], S]])).toBe(DividerProblem.EndsMeet);
  });

  it("rejects a divider end that is near the ring but not on a ring vertex", () => {
    expect(findDividerProblem(RING, [[[-104.9997, 40], N]])).toBe(DividerProblem.LooseEnd);
  });

  it("rejects a divider end that stops inside the ring", () => {
    expect(findDividerProblem(RING, [[S, CENTER]])).toBe(DividerProblem.LooseEnd);
  });

  it("rejects a divider bend outside the ring", () => {
    expect(findDividerProblem(RING, [[S, [-104.9996, 39.9999], N]])).toBe(DividerProblem.OutsideRing);
  });

  it("rejects a divider bend on a ring corner", () => {
    expect(findDividerProblem(RING, [[S, SE, N]])).toBe(DividerProblem.OutsideRing);
  });

  it("rejects a divider that crosses itself", () => {
    const zigzag: Path = [
      S,
      [-104.9994, 40.0004],
      [-104.9998, 40.0004],
      [-104.9998, 40.0002],
      [-104.9994, 40.0005],
      N,
    ];
    expect(findDividerProblem(RING, [zigzag])).toBe(DividerProblem.CrossesItself);
  });

  it("rejects a divider segment that leaves the ring and comes back between two inside points", () => {
    const notch: Path = [SW, S, SE, E, [-104.9996, 40.0003], NE, N, NW, W, SW];
    expect(findDividerProblem(notch, [[S, [-104.9993, 40.0002], [-104.9997, 40.0005], N]])).toBe(
      DividerProblem.CrossesRing,
    );
  });

  it("blocks two dividers that cross without a shared vertex", () => {
    expect(
      findDividerProblem(RING, [
        [S, N],
        [W, E],
      ]),
    ).toBe(DividerProblem.DividersCross);
  });

  it("blocks two dividers that lie on top of each other", () => {
    expect(
      findDividerProblem(RING, [
        [S, N],
        [N, S],
      ]),
    ).toBe(DividerProblem.DividersCross);
  });

  it("blocks an island of dividers that touch only each other", () => {
    const a: LngLat = [-104.9998, 40.0002];
    const b: LngLat = [-104.9994, 40.0002];
    const c: LngLat = [-104.9996, 40.0004];
    expect(
      findDividerProblem(RING, [
        [a, b],
        [b, c],
        [c, a],
      ]),
    ).toBe(DividerProblem.Island);
  });
});

describe("computeFaces", () => {
  it("gives the ring itself when there are no dividers", () => {
    const faces = computeFaces(RING, []);
    expect(faces).toHaveLength(1);
    relClose(sumAreas(faces), ringAreaM2(RING));
  });

  it("splits a square in two halves by one divider, and the halves sum to the square", () => {
    const faces = computeFaces(RING, [[S, N]]);
    expect(faces).toHaveLength(2);
    relClose(sumAreas(faces), ringAreaM2(RING));
    relClose(ringAreaM2(faces[0] as Path), ringAreaM2(faces[1] as Path));
  });

  it("splits a square in three by a T of two dividers", () => {
    const faces = computeFaces(RING, [
      [S, CENTER, N],
      [W, CENTER],
    ]);
    expect(faces).toHaveLength(3);
    relClose(sumAreas(faces), ringAreaM2(RING));
  });

  it("splits a square in four by a cross with a shared vertex", () => {
    const faces = computeFaces(RING, [
      [S, CENTER, N],
      [W, CENTER, E],
    ]);
    expect(faces).toHaveLength(4);
    relClose(sumAreas(faces), ringAreaM2(RING));
  });

  it("works for a clockwise ring and a divider with bends", () => {
    const clockwise = [...RING].reverse();
    const faces = computeFaces(clockwise, [[S, [-104.9995, 40.0002], [-104.9997, 40.0004], N]]);
    expect(faces).toHaveLength(2);
    relClose(sumAreas(faces), ringAreaM2(RING));
  });
});

describe("pointInside", () => {
  it("gives the centroid of a convex face", () => {
    expect(pointInside(RING)).toEqual([expect.closeTo(CENTER[0], 12), expect.closeTo(CENTER[1], 12)]);
  });

  it("gives a point inside an L shape whose centroid is outside", () => {
    const l: Path = [SW, SE, [-104.9992, 40.00005], [-104.99995, 40.00005], [-104.99995, 40.0006], NW, SW];
    expect(isStrictlyInsideRing(l, pointInside(l))).toBe(true);
  });
});

describe("pickFaceOwners", () => {
  it("gives each face to the oldest section whose anchor is in it", () => {
    expect(pickFaceOwners([1, 0, 1, null], 3)).toEqual([1, 0, null]);
  });
});

describe("nextSectionName", () => {
  it("uses the lowest free number", () => {
    expect(nextSectionName(["Section 1", "North", "Section 3"])).toBe("Section 2");
  });
});
