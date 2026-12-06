import { computeFaces, findDividerProblem, type LngLat, measure, type Path } from "@map-trace/geo";
import { describe, expect, it } from "vitest";
import {
  addPoint,
  attachAt,
  closeRing,
  type Draft,
  deleteDivider,
  deleteDividerPoint,
  deletePoint,
  emptyDraft,
  extendDivider,
  findSnap,
  finishActive,
  finishDivider,
  finishPath,
  insertPoint,
  moveDividerPoint,
  movePoint,
  ringOf,
  savablePaths,
  startDivider,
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

describe("dividers", () => {
  // 1 screen pixel is 1e-5 degrees, so 10 px is 1e-4 degrees.
  const toScreen = (p: LngLat) => ({ x: p[0] * 1e5, y: -p[1] * 1e5 });
  const SNAP_PX = 10;
  const ring = (): Draft => closeRing(draw([A, B, C, D]));
  const SOUTH_MID: LngLat = [-93.095, 44.9];
  const NORTH_MID: LngLat = [-93.095, 44.91];

  /** Snaps a click near p onto the ring or a divider, as the editor does. */
  const snapAt = (d: Draft, p: LngLat, skip: number | null = null) => {
    const snap = findSnap(d, toScreen([p[0] + 2e-5, p[1] + 2e-5]), toScreen, SNAP_PX, skip);
    if (!snap) throw new Error("no snap");
    return { draft: attachAt(d, snap), point: snap.point };
  };

  const splitRing = () => {
    const start = snapAt(ring(), SOUTH_MID);
    let d = startDivider(start.draft, start.point);
    const end = snapAt(d, NORTH_MID, d.activeDivider);
    d = finishDivider(extendDivider(end.draft, end.point));
    return d;
  };

  it("snaps a divider end onto a ring edge and adds that point to the ring", () => {
    const { draft, point } = snapAt(ring(), SOUTH_MID);
    // The click is 2 px east and 2 px north of the edge, so the snap lands 2 px east on the edge.
    expect(point[0]).toBeCloseTo(SOUTH_MID[0] + 2e-5, 9);
    expect(point[1]).toBeCloseTo(SOUTH_MID[1], 9);
    expect(draft.paths[0]).toEqual([A, point, B, C, D, A]);
  });

  it("snaps to an existing ring corner instead of adding a point", () => {
    const { draft, point } = snapAt(ring(), B);
    expect(point).toBe(B);
    expect(draft.paths).toEqual(ring().paths);
  });

  it("finds no snap far from every line", () => {
    expect(findSnap(ring(), toScreen([-93.095, 44.905]), toScreen, SNAP_PX, null)).toBeNull();
  });

  it("joins a divider to the ring with exact shared points, so it splits the ring in two", () => {
    const d = splitRing();
    const divider = d.dividers[0] as Path;
    const ringPath = d.paths[0] as Path;
    expect(ringPath).toContainEqual(divider[0]);
    expect(ringPath).toContainEqual(divider[1]);
    expect(findDividerProblem(ringOf(d), d.dividers)).toBeNull();
    expect(computeFaces(ringOf(d) as Path, d.dividers)).toHaveLength(2);
  });

  it("snaps a divider end onto another divider and adds that point to it", () => {
    const d = splitRing();
    const start = snapAt(d, [-93.1, 44.905]);
    let next = startDivider(start.draft, start.point);
    const end = snapAt(next, [-93.095, 44.905], next.activeDivider);
    next = finishDivider(extendDivider(end.draft, end.point));
    expect(next.dividers[0]).toHaveLength(3);
    expect(next.dividers[0]?.[1]).toEqual(end.point);
    expect(computeFaces(ringOf(next) as Path, next.dividers)).toHaveLength(3);
  });

  it("moves a divider end with the ring point that it sits on", () => {
    const d = splitRing();
    const moved: LngLat = [-93.096, 44.899];
    const index = (d.paths[0] as Path).indexOf(d.dividers[0]?.[0] as LngLat);
    const after = movePoint(d, 0, index, moved);
    expect(after.dividers[0]?.[0]).toEqual(moved);
  });

  it("moves a divider point without the ring", () => {
    const d = splitRing();
    const moved: LngLat = [-93.096, 44.9];
    const after = moveDividerPoint(d, 0, 0, moved);
    expect(after.dividers[0]?.[0]).toEqual(moved);
    expect(after.paths).toEqual(d.paths);
  });

  it("does not let a divider snap onto itself", () => {
    const start = snapAt(ring(), SOUTH_MID);
    const d = extendDivider(startDivider(start.draft, start.point), [-93.095, 44.905]);
    expect(findSnap(d, toScreen([-93.095, 44.905]), toScreen, SNAP_PX, d.activeDivider)).toBeNull();
  });

  it("deletes a divider and its sections go with it, but the ring keeps its added points", () => {
    const d = deleteDivider(splitRing(), 0);
    expect(d.dividers).toEqual([]);
    expect(d.paths[0]).toHaveLength(7);
  });

  it("drops a divider with one point when the user finishes it", () => {
    const start = snapAt(ring(), SOUTH_MID);
    expect(finishActive(startDivider(start.draft, start.point)).dividers).toEqual([]);
  });

  it("deleting a point of a 2-point divider removes the divider", () => {
    expect(deleteDividerPoint(splitRing(), 0, 1).dividers).toEqual([]);
  });
});
