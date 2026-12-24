import { isRing, type LngLat, type Path, samePoint } from "@map-trace/geo";

export enum LineKind {
  Path = "path",
  Divider = "divider",
}

/**
 * The trace being edited. Every operation returns a new Draft and leaves the
 * input unchanged, so undo is a stack of earlier Drafts.
 */
export interface Draft {
  paths: Path[];
  /** Index of the path that map clicks extend, or null when no path is in progress. */
  active: number | null;
  /** Open lines inside the ring that cut it into sections. See "Divide a trace into sections" in docs/user-guide.md. */
  dividers: Path[];
  /** Index of the divider that map clicks extend, or null when no divider is in progress. */
  activeDivider: number | null;
}

export interface VertexRef {
  line: LineKind;
  path: number;
  index: number;
}

export const emptyDraft = (): Draft => ({ paths: [], active: null, dividers: [], activeDivider: null });

/** A path closes on itself: it repeats its first point at the end. */
export function pathIsClosed(path: Path): boolean {
  return path.length >= 4 && samePoint(path[0] as LngLat, path[path.length - 1] as LngLat);
}

/** Paths with at least one segment. Saving and measuring use only these. */
export function savablePaths(d: Draft): Path[] {
  return d.paths.filter((p) => p.length >= 2);
}

/** Dividers that are not in progress. The divider that the user still draws has a loose end on purpose. */
export function finishedDividers(d: Draft): Path[] {
  return d.dividers.filter((_, i) => i !== d.activeDivider);
}

/** The ring of a trace that is one closed ring, else null. */
export function ringOf(d: Draft): Path | null {
  const paths = savablePaths(d);
  return isRing(paths) ? (paths[0] as Path) : null;
}

/** A trace that is one closed ring takes no new paths; the user edits its points instead. */
export function acceptsNewPoints(d: Draft): boolean {
  return d.active !== null || !isRing(d.paths);
}

export function addPoint(d: Draft, p: LngLat): Draft {
  if (!acceptsNewPoints(d)) return d;
  if (d.active === null) return { ...d, paths: [...d.paths, [p]], active: d.paths.length };
  const paths = d.paths.map((path, i) => (i === d.active ? [...path, p] : path));
  return { ...d, paths };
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
  return { ...d, paths, active: null };
}

/** Ends the active path. A path with a single point has no segment, so it goes away. */
export function finishPath(d: Draft): Draft {
  if (d.active === null) return d;
  const paths = d.paths.filter((p, i) => i !== d.active || p.length >= 2);
  return { ...d, paths, active: null };
}

/** Moves every point at `from` to `to`, so lines that share a point stay joined. */
function moveShared(paths: Path[], from: LngLat, to: LngLat): Path[] {
  return paths.map((path) =>
    path.some((q) => samePoint(q, from)) ? path.map((q) => (samePoint(q, from) ? to : q)) : path,
  );
}

/** Moves a point of a path. Divider points on that point move with it, so the dividers stay on the ring. */
export function movePoint(d: Draft, pathIndex: number, pointIndex: number, p: LngLat): Draft {
  const old = d.paths[pathIndex]?.[pointIndex];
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
  return { ...d, paths, dividers: old ? moveShared(d.dividers, old, p) : d.dividers };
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
    return { ...d, paths: d.paths.map((p, i) => (i === pathIndex ? next : p)) };
  }
  const paths = d.paths.filter((_, i) => i !== pathIndex);
  let active = d.active;
  if (active === pathIndex) active = null;
  else if (active !== null && active > pathIndex) active -= 1;
  return { ...d, paths, active };
}

/** Adds a point in the middle of segment `segmentIndex` (from point i to point i+1). */
export function insertPoint(d: Draft, pathIndex: number, segmentIndex: number, p: LngLat): Draft {
  const paths = d.paths.map((path, i) =>
    i === pathIndex ? [...path.slice(0, segmentIndex + 1), p, ...path.slice(segmentIndex + 1)] : path,
  );
  return { ...d, paths };
}

// ---------- Dividers ----------

export function canAddDivider(d: Draft): boolean {
  return ringOf(d) !== null && d.active === null && d.activeDivider === null;
}

/** Starts a divider at p. The caller snaps p onto the ring or a divider first (see snapAndAttach). */
export function startDivider(d: Draft, p: LngLat): Draft {
  return { ...d, dividers: [...d.dividers, [p]], activeDivider: d.dividers.length };
}

export function extendDivider(d: Draft, p: LngLat): Draft {
  if (d.activeDivider === null) return d;
  return { ...d, dividers: d.dividers.map((line, i) => (i === d.activeDivider ? [...line, p] : line)) };
}

/** Ends the divider in progress. A divider with a single point has no segment, so it goes away. */
export function finishDivider(d: Draft): Draft {
  if (d.activeDivider === null) return d;
  const dividers = d.dividers.filter((line, i) => i !== d.activeDivider || line.length >= 2);
  return { ...d, dividers, activeDivider: null };
}

/** Ends whatever the user draws: a divider or a path. */
export function finishActive(d: Draft): Draft {
  return d.activeDivider === null ? finishPath(d) : finishDivider(d);
}

export function deleteDivider(d: Draft, index: number): Draft {
  if (!d.dividers[index]) return d;
  let activeDivider = d.activeDivider;
  if (activeDivider === index) activeDivider = null;
  else if (activeDivider !== null && activeDivider > index) activeDivider -= 1;
  return { ...d, dividers: d.dividers.filter((_, i) => i !== index), activeDivider };
}

/**
 * Moves a divider point. Points of other dividers on the same spot move with it, so a junction stays a junction. The
 * ring does not move: a divider end on the ring comes off it, and the caller snaps it again when the drag ends.
 */
export function moveDividerPoint(d: Draft, dividerIndex: number, pointIndex: number, p: LngLat): Draft {
  const old = d.dividers[dividerIndex]?.[pointIndex];
  if (!old) return d;
  return { ...d, dividers: moveShared(d.dividers, old, p) };
}

/** Removes a divider point. A finished divider left with one point goes away. */
export function deleteDividerPoint(d: Draft, dividerIndex: number, pointIndex: number): Draft {
  const line = d.dividers[dividerIndex];
  if (!line) return d;
  const next = line.filter((_, i) => i !== pointIndex);
  if (next.length >= 2 || (dividerIndex === d.activeDivider && next.length > 0)) {
    return { ...d, dividers: d.dividers.map((l, i) => (i === dividerIndex ? next : l)) };
  }
  return deleteDivider(d, dividerIndex);
}

export function insertDividerPoint(d: Draft, dividerIndex: number, segmentIndex: number, p: LngLat): Draft {
  const dividers = d.dividers.map((line, i) =>
    i === dividerIndex ? [...line.slice(0, segmentIndex + 1), p, ...line.slice(segmentIndex + 1)] : line,
  );
  return { ...d, dividers };
}

export function pointAt(d: Draft, ref: VertexRef): LngLat | undefined {
  return (ref.line === LineKind.Path ? d.paths : d.dividers)[ref.path]?.[ref.index];
}

// ---------- Snapping ----------

export interface ScreenPoint {
  x: number;
  y: number;
}
export type ToScreen = (p: LngLat) => ScreenPoint;

/** A spot on the ring or on a divider. `vertex` is set when the spot is an existing point, else `segment`. */
export interface Snap {
  point: LngLat;
  line: LineKind;
  path: number;
  vertex: number | null;
  segment: number | null;
}

/** The lines a divider can end on: the ring and every divider except `skipDivider`. */
function snapTargets(d: Draft, skipDivider: number | null): { line: LineKind; path: number; points: Path }[] {
  const ring = ringOf(d);
  const targets = ring ? [{ line: LineKind.Path, path: d.paths.indexOf(ring), points: ring }] : [];
  d.dividers.forEach((points, path) => {
    if (path !== skipDivider && points.length >= 2) targets.push({ line: LineKind.Divider, path, points });
  });
  return targets;
}

/**
 * The spot on the ring or a divider nearest to `at`, within `tolerancePx` on screen. An existing point wins over a
 * spot on a segment, so a divider does not add a point next to a corner.
 */
export function findSnap(
  d: Draft,
  at: ScreenPoint,
  toScreen: ToScreen,
  tolerancePx: number,
  skipDivider: number | null,
): Snap | null {
  const targets = snapTargets(d, skipDivider);
  let best: Snap | null = null;
  let bestDistance = tolerancePx;
  for (const t of targets) {
    t.points.forEach((p, vertex) => {
      const s = toScreen(p);
      const distance = Math.hypot(s.x - at.x, s.y - at.y);
      if (distance <= bestDistance) {
        bestDistance = distance;
        best = { point: p, line: t.line, path: t.path, vertex, segment: null };
      }
    });
  }
  if (best) return best;
  for (const t of targets) {
    for (let segment = 0; segment < t.points.length - 1; segment++) {
      const a = t.points[segment] as LngLat;
      const b = t.points[segment + 1] as LngLat;
      const sa = toScreen(a);
      const sb = toScreen(b);
      const dx = sb.x - sa.x;
      const dy = sb.y - sa.y;
      const lengthSquared = dx * dx + dy * dy;
      if (lengthSquared === 0) continue;
      const along = Math.max(0, Math.min(1, ((at.x - sa.x) * dx + (at.y - sa.y) * dy) / lengthSquared));
      const distance = Math.hypot(sa.x + along * dx - at.x, sa.y + along * dy - at.y);
      if (distance <= bestDistance) {
        bestDistance = distance;
        const point: LngLat = [a[0] + along * (b[0] - a[0]), a[1] + along * (b[1] - a[1])];
        best = { point, line: t.line, path: t.path, vertex: null, segment };
      }
    }
  }
  return best;
}

/**
 * Makes the snap spot a point of the line that it is on, so the divider end and that line share one exact
 * coordinate. The API and PostGIS need that shared coordinate to join the lines.
 */
export function attachAt(d: Draft, snap: Snap): Draft {
  if (snap.segment === null) return d;
  return snap.line === LineKind.Path
    ? insertPoint(d, snap.path, snap.segment, snap.point)
    : insertDividerPoint(d, snap.path, snap.segment, snap.point);
}

/** True if p is a point of the ring or of a divider other than `skipDivider`. */
export function isOnSnapTarget(d: Draft, p: LngLat, skipDivider: number | null): boolean {
  return snapTargets(d, skipDivider).some((t) => t.points.some((q) => samePoint(q, p)));
}
