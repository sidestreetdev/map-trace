import { type LngLat, measure, type Path } from "@map-trace/geo";
import { describe, expect, it } from "vitest";
import {
  addPoint,
  closeRing,
  type Draft,
  deletePoint,
  emptyDraft,
  finishPath,
  insertPoint,
  movePoint,
  savablePaths,
} from "./editor.ts";

const A: LngLat = [-93.1, 44.9];
const B: LngLat = [-93.09, 44.9];
const C: LngLat = [-93.09, 44.91];
const D: LngLat = [-93.1, 44.91];

const draw = (points: LngLat[], d: Draft = emptyDraft()) => points.reduce(addPoint, d);

describe("drawing", () => {
  it("a click after finishing a path starts a separate path, so the trace stays open", () => {
    let d = finishPath(draw([A, B]));
    d = finishPath(draw([C, D], d));
    expect(d.paths).toEqual([
      [A, B],
      [C, D],
    ]);
    expect(measure(savablePaths(d)).kind).toBe("open");
  });

  it("closing on the first point makes a ring with area", () => {
    const d = closeRing(draw([A, B, C, D]));
    expect(d.paths).toEqual([[A, B, C, D, A]]);
    expect(d.active).toBeNull();
    expect(measure(savablePaths(d)).kind).toBe("closed");
  });

  it("ignores new map clicks once the trace is a ring", () => {
    const ring = closeRing(draw([A, B, C]));
    expect(addPoint(ring, D)).toBe(ring);
  });

  it("drops a one-point path when the user finishes it", () => {
    const d = finishPath(draw([A], finishPath(draw([A, B]))));
    expect(d.paths).toEqual([[A, B]]);
  });

  it("does not close a path with fewer than 3 points", () => {
    const d = draw([A, B]);
    expect(closeRing(d)).toBe(d);
  });
});

describe("editing", () => {
  const ring = (): Draft => closeRing(draw([A, B, C, D]));

  it("moving the first corner of a ring also moves the closing point", () => {
    const moved: LngLat = [-93.105, 44.895];
    const d = movePoint(ring(), 0, 0, moved);
    const path = d.paths[0] as Path;
    expect(path[0]).toEqual(moved);
    expect(path[path.length - 1]).toEqual(moved);
    expect(measure(savablePaths(d)).kind).toBe("closed");
  });

  it("deleting a corner of a 4-corner ring keeps a closed 3-corner ring", () => {
    const d = deletePoint(ring(), 0, 2);
    expect(d.paths).toEqual([[A, B, D, A]]);
    expect(measure(savablePaths(d)).kind).toBe("closed");
  });

  it("deleting the closing point of a ring removes the first corner", () => {
    const d = deletePoint(ring(), 0, 4);
    expect(d.paths).toEqual([[B, C, D, B]]);
  });

  it("deleting a corner of a 3-corner ring leaves an open path", () => {
    const d = deletePoint(closeRing(draw([A, B, C])), 0, 1);
    expect(d.paths).toEqual([[A, C]]);
    expect(measure(savablePaths(d)).kind).toBe("open");
  });

  it("deleting a point of a finished 2-point path removes the path", () => {
    const d = deletePoint(finishPath(draw([C, D], finishPath(draw([A, B])))), 0, 0);
    expect(d.paths).toEqual([[C, D]]);
  });

  it("keeps the active path index right when an earlier path goes away", () => {
    let d = draw([C, D, A], finishPath(draw([A, B])));
    d = deletePoint(d, 0, 1);
    expect(d.active).toBe(0);
    expect(addPoint(d, B).paths).toEqual([[C, D, A, B]]);
  });

  it("inserting a point on a segment adds it between the segment ends", () => {
    const mid: LngLat = [-93.095, 44.899];
    const d = insertPoint(ring(), 0, 0, mid);
    expect(d.paths).toEqual([[A, mid, B, C, D, A]]);
    expect(measure(savablePaths(d)).kind).toBe("closed");
  });
});
