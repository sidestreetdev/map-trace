import { isRing, type LngLat, type Path } from "@map-trace/geo";

/**
 * The trace being edited. Every operation returns a new Draft and leaves the
 * input unchanged, so undo is a stack of earlier Drafts.
 */
export interface Draft {
  paths: Path[];
  /** Index of the path that map clicks extend, or null when no path is in progress. */
  active: number | null;
}

export const emptyDraft = (): Draft => ({ paths: [], active: null });

const same = (a: LngLat, b: LngLat) => a[0] === b[0] && a[1] === b[1];

/** A path closes on itself: it repeats its first point at the end. */
export function pathIsClosed(path: Path): boolean {
  return path.length >= 4 && same(path[0] as LngLat, path[path.length - 1] as LngLat);
}

/** Paths with at least one segment. Saving and measuring use only these. */
export function savablePaths(d: Draft): Path[] {
  return d.paths.filter((p) => p.length >= 2);
}

/** A trace that is one closed ring takes no new paths; the user edits its points instead. */
export function acceptsNewPoints(d: Draft): boolean {
  return d.active !== null || !isRing(d.paths);
}

export function addPoint(d: Draft, p: LngLat): Draft {
  if (!acceptsNewPoints(d)) return d;
  if (d.active === null) return { paths: [...d.paths, [p]], active: d.paths.length };
  const paths = d.paths.map((path, i) => (i === d.active ? [...path, p] : path));
  return { paths, active: d.active };
}

/** True if a click on this point should close the active path into a ring. */
export function canCloseAt(d: Draft, pathIndex: number, pointIndex: number): boolean {
  return d.active === pathIndex && pointIndex === 0 && (d.paths[pathIndex]?.length ?? 0) >= 3;
}

export function closeRing(d: Draft): Draft {
  if (d.active === null) return d;
  const path = d.paths[d.active] as Path;
  if (path.length < 3) return d;
  const paths = d.paths.map((p, i) => (i === d.active ? [...p, p[0] as LngLat] : p));
  return { paths, active: null };
}

/** Ends the active path. A path with a single point has no segment, so it goes away. */
export function finishPath(d: Draft): Draft {
  if (d.active === null) return d;
  const paths = d.paths.filter((p, i) => i !== d.active || p.length >= 2);
  return { paths, active: null };
}

export function movePoint(d: Draft, pathIndex: number, pointIndex: number, p: LngLat): Draft {
  const paths = d.paths.map((path, i) => {
    if (i !== pathIndex) return path;
    const next = [...path];
    next[pointIndex] = p;
    // The first and last points of a ring are one corner; move them together.
    if (pathIsClosed(path) && (pointIndex === 0 || pointIndex === path.length - 1)) {
      next[0] = p;
      next[next.length - 1] = p;
    }
    return next;
  });
  return { paths, active: d.active };
}

/**
 * Removes a point. A ring that still has 3 corners stays closed. A ring with
 * fewer corners becomes an open path. A path left with no segment goes away,
 * unless the user is still drawing it.
 */
export function deletePoint(d: Draft, pathIndex: number, pointIndex: number): Draft {
  const path = d.paths[pathIndex];
  if (!path) return d;
  let next: Path;
  if (pathIsClosed(path)) {
    const corners = path.slice(0, -1);
    corners.splice(pointIndex === path.length - 1 ? 0 : pointIndex, 1);
    next = corners.length >= 3 ? [...corners, corners[0] as LngLat] : corners;
  } else {
    next = path.filter((_, i) => i !== pointIndex);
  }
  const keep = next.length >= 2 || (pathIndex === d.active && next.length > 0);
  if (keep) {
    return { paths: d.paths.map((p, i) => (i === pathIndex ? next : p)), active: d.active };
  }
  const paths = d.paths.filter((_, i) => i !== pathIndex);
  let active = d.active;
  if (active === pathIndex) active = null;
  else if (active !== null && active > pathIndex) active -= 1;
  return { paths, active };
}

/** Adds a point in the middle of segment `segmentIndex` (from point i to point i+1). */
export function insertPoint(d: Draft, pathIndex: number, segmentIndex: number, p: LngLat): Draft {
  const paths = d.paths.map((path, i) =>
    i === pathIndex ? [...path.slice(0, segmentIndex + 1), p, ...path.slice(segmentIndex + 1)] : path,
  );
  return { paths, active: d.active };
}
