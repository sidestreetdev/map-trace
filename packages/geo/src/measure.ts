import { Geodesic } from "geographiclib-geodesic";

/** [longitude, latitude] in degrees, WGS84. Same order as GeoJSON. */
export type LngLat = [number, number];
export type Path = LngLat[];

/** International acre: 43 560 ft², with 1 ft = 0.3048 m. */
export const M2_PER_ACRE = 4046.8564224;

const geod = Geodesic.WGS84;

export function segmentDistanceM(a: LngLat, b: LngLat): number {
  // Inverse() returns s12 with the default outmask; the type marks it optional.
  return geod.Inverse(a[1], a[0], b[1], b[0]).s12 ?? 0;
}

export function pathDistanceM(path: Path): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    total += segmentDistanceM(path[i - 1] as LngLat, path[i] as LngLat);
  }
  return total;
}

export function traceDistanceM(paths: Path[]): number {
  return paths.reduce((sum, p) => sum + pathDistanceM(p), 0);
}

export const samePoint = (a: LngLat, b: LngLat) => a[0] === b[0] && a[1] === b[1];

/**
 * Rules 1-3 of the closed-ring rule (see docs/rules.md): exactly one path, at least
 * 3 distinct corners, and the last point equals the first point exactly.
 */
export function isRing(paths: Path[]): boolean {
  if (paths.length !== 1) return false;
  const ring = paths[0] as Path;
  if (ring.length < 4) return false;
  if (!samePoint(ring[0] as LngLat, ring[ring.length - 1] as LngLat)) return false;
  const corners = new Set(ring.slice(0, -1).map((p) => `${p[0]},${p[1]}`));
  return corners.size >= 3;
}

export function orient(a: LngLat, b: LngLat, c: LngLat): number {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

export function onSegment(a: LngLat, b: LngLat, p: LngLat): boolean {
  return (
    Math.min(a[0], b[0]) <= p[0] &&
    p[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= p[1] &&
    p[1] <= Math.max(a[1], b[1])
  );
}

export function segmentsTouch(p1: LngLat, p2: LngLat, q1: LngLat, q2: LngLat): boolean {
  const o1 = orient(p1, p2, q1);
  const o2 = orient(p1, p2, q2);
  const o3 = orient(q1, q2, p1);
  const o4 = orient(q1, q2, p2);
  if (o1 !== o2 && o3 !== o4) return true;
  return (
    (o1 === 0 && onSegment(p1, p2, q1)) ||
    (o2 === 0 && onSegment(p1, p2, q2)) ||
    (o3 === 0 && onSegment(q1, q2, p1)) ||
    (o4 === 0 && onSegment(q1, q2, p2))
  );
}

/**
 * True if two non-neighbor edges of the ring touch or cross.
 *
 * This test is planar in lng/lat degrees, not geodesic. A geodesic and the
 * straight lng/lat line between two points differ by far less than a click's
 * precision at the field-sized scales this app is for, so the answer is the
 * same. It does not handle rings that cross the antimeridian.
 */
export function ringSelfIntersects(ring: Path): boolean {
  const n = ring.length - 1;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const neighbors = j === i + 1 || (i === 0 && j === n - 1);
      if (neighbors) continue;
      if (segmentsTouch(ring[i] as LngLat, ring[i + 1] as LngLat, ring[j] as LngLat, ring[j + 1] as LngLat)) {
        return true;
      }
    }
  }
  return false;
}

export function ringAreaM2(ring: Path): number {
  const poly = geod.Polygon(false);
  // The ring repeats its first point at the end; PolygonArea closes the ring itself.
  for (const [lng, lat] of ring.slice(0, -1)) poly.AddPoint(lat, lng);
  // sign=true gives a signed area for clockwise rings. With sign=false, a
  // clockwise ring returns the area of the rest of the earth instead.
  return Math.abs(poly.Compute(false, true).area ?? 0);
}

export type Measurement =
  | { kind: "open"; distanceM: number; areaAcres: null }
  | { kind: "closed"; distanceM: number; areaAcres: number }
  | { kind: "self-intersecting"; distanceM: number; areaAcres: null };

export function measure(paths: Path[]): Measurement {
  const distanceM = traceDistanceM(paths);
  if (!isRing(paths)) return { kind: "open", distanceM, areaAcres: null };
  const ring = paths[0] as Path;
  if (ringSelfIntersects(ring)) return { kind: "self-intersecting", distanceM, areaAcres: null };
  return { kind: "closed", distanceM, areaAcres: ringAreaM2(ring) / M2_PER_ACRE };
}
