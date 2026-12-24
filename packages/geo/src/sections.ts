import { type LngLat, onSegment, orient, type Path, samePoint, segmentsTouch } from "./measure.ts";

// Divider rules, in the order they are checked. All tests are planar on lng/lat, like the ring self-crossing rule.
export enum DividerProblem {
  NeedsClosedRing = "needs-closed-ring",
  TooShort = "too-short",
  RepeatedPoint = "repeated-point",
  EndsMeet = "ends-meet",
  LooseEnd = "loose-end",
  OutsideRing = "outside-ring",
  CrossesItself = "crosses-itself",
  CrossesRing = "crosses-ring",
  DividersCross = "dividers-cross",
  Island = "island",
}

export const DIVIDER_PROBLEM_MESSAGES: Record<DividerProblem, string> = {
  [DividerProblem.NeedsClosedRing]: "Dividers need a closed boundary.",
  [DividerProblem.TooShort]: "A divider needs at least 2 points.",
  [DividerProblem.RepeatedPoint]: "A divider has two points in the same place.",
  [DividerProblem.EndsMeet]: "A divider must end at two different points.",
  [DividerProblem.LooseEnd]: "A divider end must touch the boundary or another divider.",
  [DividerProblem.OutsideRing]:
    "A divider point is outside the boundary or on it. Only divider ends touch the boundary.",
  [DividerProblem.CrossesItself]: "A divider crosses itself.",
  [DividerProblem.CrossesRing]: "A divider crosses the boundary.",
  [DividerProblem.DividersCross]: "Dividers cross. End one divider on the other.",
  [DividerProblem.Island]: "Divider must connect to the boundary.",
};

const RING_OWNER = -1;

interface Segment {
  a: LngLat;
  b: LngLat;
  /** RING_OWNER for the ring, else the divider index. */
  owner: number;
}

const pointKey = (p: LngLat) => `${p[0]},${p[1]}`;

function isOnRingBoundary(ring: Path, p: LngLat): boolean {
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i] as LngLat;
    const b = ring[i + 1] as LngLat;
    if (orient(a, b, p) === 0 && onSegment(a, b, p)) return true;
  }
  return false;
}

/** True if p is inside the ring and not on its edge. */
export function isStrictlyInsideRing(ring: Path, p: LngLat): boolean {
  if (isOnRingBoundary(ring, p)) return false;
  let inside = false;
  for (let i = 0; i < ring.length - 1; i++) {
    const [ax, ay] = ring[i] as LngLat;
    const [bx, by] = ring[i + 1] as LngLat;
    if (ay > p[1] !== by > p[1] && p[0] < ((bx - ax) * (p[1] - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/** Two segments that share exactly one end and do not lie on top of each other meet only at that end. */
function meetOnlyAtSharedEnd(s: Segment, t: Segment): boolean {
  const sharesA = samePoint(s.a, t.a) || samePoint(s.a, t.b);
  const sharesB = samePoint(s.b, t.a) || samePoint(s.b, t.b);
  if (sharesA === sharesB) return false;
  const corner = sharesA ? s.a : s.b;
  const sOther = sharesA ? s.b : s.a;
  const tOther = samePoint(t.a, corner) ? t.b : t.a;
  if (orient(corner, sOther, tOther) !== 0) return true;
  // Collinear: they overlap if both go the same way from the shared end.
  const dot =
    (sOther[0] - corner[0]) * (tOther[0] - corner[0]) + (sOther[1] - corner[1]) * (tOther[1] - corner[1]);
  return dot < 0;
}

function segmentsOf(path: Path, owner: number): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i < path.length - 1; i++)
    out.push({ a: path[i] as LngLat, b: path[i + 1] as LngLat, owner });
  return out;
}

function crossingProblem(s: Segment, t: Segment): DividerProblem {
  if (s.owner === RING_OWNER || t.owner === RING_OWNER) return DividerProblem.CrossesRing;
  return s.owner === t.owner ? DividerProblem.CrossesItself : DividerProblem.DividersCross;
}

function findRoot(parent: Map<string, string>, k: string): string {
  let root = k;
  while (parent.get(root) !== root) root = parent.get(root) ?? root;
  parent.set(k, root);
  return root;
}

function joinPath(parent: Map<string, string>, path: Path) {
  for (const p of path) if (!parent.has(pointKey(p))) parent.set(pointKey(p), pointKey(p));
  const first = findRoot(parent, pointKey(path[0] as LngLat));
  for (const p of path) parent.set(findRoot(parent, pointKey(p)), first);
}

/** False if some dividers touch only each other. PostGIS would make a face with a hole from such an island. */
function allDividersReachRing(ring: Path, dividers: Path[]): boolean {
  const parent = new Map<string, string>();
  joinPath(parent, ring);
  for (const d of dividers) joinPath(parent, d);
  const ringRoot = findRoot(parent, pointKey(ring[0] as LngLat));
  return dividers.every((d) => findRoot(parent, pointKey(d[0] as LngLat)) === ringRoot);
}

/**
 * The first rule that the dividers break, or null if they are valid. `ring` is null when the trace is not one closed
 * ring. See "Divide a trace into sections" in docs/user-guide.md.
 */
export function findDividerProblem(ring: Path | null, dividers: Path[]): DividerProblem | null {
  if (dividers.length === 0) return null;
  if (!ring) return DividerProblem.NeedsClosedRing;
  for (const d of dividers) {
    if (d.length < 2) return DividerProblem.TooShort;
    for (let i = 1; i < d.length; i++) {
      if (samePoint(d[i - 1] as LngLat, d[i] as LngLat)) return DividerProblem.RepeatedPoint;
    }
    if (samePoint(d[0] as LngLat, d[d.length - 1] as LngLat)) return DividerProblem.EndsMeet;
  }

  const ringKeys = new Set(ring.map(pointKey));
  const keysOfDivider = dividers.map((d) => new Set(d.map(pointKey)));
  for (const [i, d] of dividers.entries()) {
    for (const end of [d[0] as LngLat, d[d.length - 1] as LngLat]) {
      const k = pointKey(end);
      const touches = ringKeys.has(k) || keysOfDivider.some((keys, j) => j !== i && keys.has(k));
      if (!touches) return DividerProblem.LooseEnd;
    }
  }
  for (const d of dividers) {
    for (const p of d.slice(1, -1)) if (!isStrictlyInsideRing(ring, p)) return DividerProblem.OutsideRing;
    for (const end of [d[0] as LngLat, d[d.length - 1] as LngLat]) {
      if (!ringKeys.has(pointKey(end)) && !isStrictlyInsideRing(ring, end)) return DividerProblem.OutsideRing;
    }
  }

  const ringSegments = segmentsOf(ring, RING_OWNER);
  const dividerSegments = dividers.flatMap((d, i) => segmentsOf(d, i));
  for (const [i, s] of dividerSegments.entries()) {
    for (const t of [...ringSegments, ...dividerSegments.slice(i + 1)]) {
      if (segmentsTouch(s.a, s.b, t.a, t.b) && !meetOnlyAtSharedEnd(s, t)) return crossingProblem(s, t);
    }
  }

  return allDividersReachRing(ring, dividers) ? null : DividerProblem.Island;
}

function signedPlanarArea(ring: Path): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [ax, ay] = ring[i] as LngLat;
    const [bx, by] = ring[i + 1] as LngLat;
    sum += ax * by - bx * ay;
  }
  return sum / 2;
}

/**
 * The faces (sections) that the dividers cut the ring into, as closed counterclockwise rings. The input must pass
 * findDividerProblem, so every meeting point is a shared vertex and no face has a hole.
 *
 * It walks the planar graph: from edge u→v, the next edge leaves v by the sharpest left turn. Each walk traces one
 * face. The outer face is the one walk with a negative area.
 */
export function computeFaces(ring: Path, dividers: Path[]): Path[] {
  const points = new Map<string, LngLat>();
  const neighbors = new Map<string, string[]>();
  const addEdge = (a: LngLat, b: LngLat) => {
    const ka = pointKey(a);
    const kb = pointKey(b);
    if (ka === kb) return;
    points.set(ka, a);
    points.set(kb, b);
    const na = neighbors.get(ka) ?? [];
    if (na.includes(kb)) return;
    neighbors.set(ka, [...na, kb]);
    neighbors.set(kb, [...(neighbors.get(kb) ?? []), ka]);
  };
  for (const path of [ring, ...dividers]) {
    for (let i = 0; i < path.length - 1; i++) addEdge(path[i] as LngLat, path[i + 1] as LngLat);
  }
  const angle = (from: string, to: string) => {
    const a = points.get(from) as LngLat;
    const b = points.get(to) as LngLat;
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  };
  for (const [k, list] of neighbors) list.sort((x, y) => angle(k, x) - angle(k, y));

  const visited = new Set<string>();
  const faces: Path[] = [];
  for (const [start, list] of neighbors) {
    for (const first of list) {
      if (visited.has(`${start}>${first}`)) continue;
      const face: LngLat[] = [points.get(start) as LngLat];
      let from = start;
      let to = first;
      while (!visited.has(`${from}>${to}`)) {
        visited.add(`${from}>${to}`);
        face.push(points.get(to) as LngLat);
        const around = neighbors.get(to) as string[];
        const back = around.indexOf(from);
        const next = around[(back - 1 + around.length) % around.length] as string;
        from = to;
        to = next;
      }
      if (signedPlanarArea(face) > 0) faces.push(face);
    }
  }
  return faces;
}

/**
 * A point inside the polygon, for a section label and anchor. The centroid when it is inside, else the middle of the
 * widest span of a horizontal line through the middle of the bounding box.
 */
export function pointInside(ring: Path): LngLat {
  const corners = ring.slice(0, -1);
  const centroid: LngLat = [
    corners.reduce((s, p) => s + p[0], 0) / corners.length,
    corners.reduce((s, p) => s + p[1], 0) / corners.length,
  ];
  if (isStrictlyInsideRing(ring, centroid)) return centroid;
  const lats = corners.map((p) => p[1]);
  const y = (Math.min(...lats) + Math.max(...lats)) / 2;
  const xs: number[] = [];
  for (let i = 0; i < ring.length - 1; i++) {
    const [ax, ay] = ring[i] as LngLat;
    const [bx, by] = ring[i + 1] as LngLat;
    if (ay > y !== by > y) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
  }
  xs.sort((a, b) => a - b);
  let best: LngLat = centroid;
  let widest = -1;
  for (let i = 0; i + 1 < xs.length; i += 2) {
    const width = (xs[i + 1] as number) - (xs[i] as number);
    if (width > widest) {
      widest = width;
      best = [((xs[i] as number) + (xs[i + 1] as number)) / 2, y];
    }
  }
  return best;
}

/**
 * For each face, the index of the section that keeps it: the first section (the oldest) whose anchor is in that face.
 * `faceOfAnchor[i]` is the face that holds the anchor of section i, or null. The other sections in a face lose it.
 */
export function pickFaceOwners(faceOfAnchor: (number | null)[], faceCount: number): (number | null)[] {
  const owners: (number | null)[] = Array.from({ length: faceCount }, () => null);
  faceOfAnchor.forEach((face, section) => {
    if (face !== null && owners[face] === null) owners[face] = section;
  });
  return owners;
}

/** "Section N" with the lowest N that no name in use has. */
export function nextSectionName(namesInUse: Iterable<string>): string {
  const used = new Set(namesInUse);
  let n = 1;
  while (used.has(`Section ${n}`)) n++;
  return `Section ${n}`;
}
