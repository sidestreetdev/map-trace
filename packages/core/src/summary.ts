import { M2_PER_ACRE, type Path, ringAreaM2, traceDistanceM } from "@map-trace/geo";
import GeometryFactory from "jsts/org/locationtech/jts/geom/GeometryFactory.js";
import GeoJSONReader from "jsts/org/locationtech/jts/io/GeoJSONReader.js";
import GeoJSONWriter from "jsts/org/locationtech/jts/io/GeoJSONWriter.js";
import UnaryUnionOp from "jsts/org/locationtech/jts/operation/union/UnaryUnionOp.js";
import { assertSelectedIds } from "./input.ts";
import type { SelectionSummary, Trace } from "./types.ts";

/** The parts of a trace that the totals need. */
export type SummarizedTrace = Pick<
  Trace,
  "id" | "isClosed" | "distanceM" | "areaAcres" | "paths" | "dividers" | "sections"
>;

interface SelectedItem {
  distanceM: number;
  areaAcres: number | null;
  /** Null for an open trace. */
  ring: Path | null;
  lines: Path[];
}

/** The first ring of a polygon is its outside. The others are holes. */
type PolygonRings = Path[];

type LineUnion = { type: "LineString"; coordinates: Path } | { type: "MultiLineString"; coordinates: Path[] };

type AreaUnion =
  | { type: "Polygon"; coordinates: PolygonRings }
  | { type: "MultiPolygon"; coordinates: PolygonRings[] };

/** GeoJSON in and out. JSTS keeps the kind: the union of lines is lines, and the union of areas is areas. */
function unionGeometry<Union extends LineUnion | AreaUnion>(geometry: object): Union {
  const parsed = new GeoJSONReader(new GeometryFactory()).read(geometry);
  return new GeoJSONWriter().write(UnaryUnionOp.union(parsed));
}

function polygonAreaM2([outside, ...holes]: PolygonRings): number {
  return holes.reduce((area, hole) => area - ringAreaM2(hole), ringAreaM2(outside as Path));
}

function measureCoveredAcres(rings: Path[]): number {
  const union = unionGeometry<AreaUnion>({
    type: "GeometryCollection",
    geometries: rings.map((ring) => ({ type: "Polygon", coordinates: [ring] })),
  });
  const polygons = union.type === "Polygon" ? [union.coordinates] : union.coordinates;
  return polygons.reduce((area, polygon) => area + polygonAreaM2(polygon), 0) / M2_PER_ACRE;
}

function measureCoveredDistanceM(lines: Path[]): number {
  const union = unionGeometry<LineUnion>({ type: "MultiLineString", coordinates: lines });
  return traceDistanceM(union.type === "LineString" ? [union.coordinates] : union.coordinates);
}

function listSelectedItems(traces: SummarizedTrace[], ids: Set<string>): SelectedItem[] {
  return traces.flatMap((trace) => {
    const sections = trace.sections
      .filter((section) => ids.has(section.id))
      .map(({ perimeterM, areaAcres, ring }) => ({ distanceM: perimeterM, areaAcres, ring, lines: [ring] }));
    if (!ids.has(trace.id)) return sections;
    const { distanceM, areaAcres, isClosed, paths, dividers } = trace;
    const ring = isClosed ? (paths[0] as Path) : null;
    return [{ distanceM, areaAcres, ring, lines: [...paths, ...dividers] }, ...sections];
  });
}

/**
 * The totals of the selected traces and sections. An id that matches nothing is ignored, so a trace deleted in another
 * tab does not break the totals.
 *
 * The unions run in the plane on lng/lat, then area and length are measured on the ellipsoid. At field scale the
 * difference to a true geodesic union is far below what the UI shows. Sections share exact coordinates with their ring
 * and dividers, so the union of the lines counts a shared fence once.
 */
export function summarizeSelection(traces: SummarizedTrace[], ids: string[]): SelectionSummary {
  assertSelectedIds(ids);
  const items = listSelectedItems(traces, new Set(ids));
  const rings = items.flatMap((item) => (item.ring ? [item.ring] : []));
  const lines = items.flatMap((item) => item.lines);
  return {
    count: items.length,
    distanceM: items.reduce((sum, item) => sum + item.distanceM, 0),
    summedAcres: rings.length ? items.reduce((sum, item) => sum + (item.areaAcres ?? 0), 0) : null,
    coveredAcres: rings.length ? measureCoveredAcres(rings) : null,
    coveredDistanceM: lines.length ? measureCoveredDistanceM(lines) : 0,
  };
}
