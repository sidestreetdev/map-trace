import {
  type LngLat,
  M2_PER_ACRE,
  nextSectionName,
  type Path,
  pathDistanceM,
  pickFaceOwners,
  ringAreaM2,
} from "@map-trace/geo";
import type pg from "pg";

export interface SectionInput {
  id?: string;
  name: string;
  anchor: LngLat;
}

interface Candidate {
  id: string | null;
  name: string;
  anchor: LngLat;
}

interface FaceRow {
  geojson: string;
  inner_point: string;
  anchors: number[];
}

export class UnprocessableError extends Error {
  readonly statusCode = 422;
}

export class NotFoundError extends Error {
  readonly statusCode = 404;
}

// ST_Node splits lines where they meet. The divider rules already put a shared vertex at every meeting point, so
// this does not move a coordinate. ST_Polygonize then gives one polygon per face.
const FACES_SQL = `
  WITH linework AS (
    SELECT ST_Node(ST_CollectionExtract(ST_Collect(geom, dividers), 2)) AS g FROM traces WHERE id = $1
  ), faces AS (
    SELECT d.geom, row_number() OVER (ORDER BY d.path) AS face_no
    FROM (SELECT ST_Polygonize(g) AS c FROM linework) p, ST_Dump(p.c) d
  )
  SELECT ST_AsGeoJSON(f.geom, 15) AS geojson,
         ST_AsGeoJSON(ST_PointOnSurface(f.geom), 15) AS inner_point,
         ARRAY(SELECT (a.n - 1)::int
               FROM unnest($2::float8[], $3::float8[]) WITH ORDINALITY AS a(lng, lat, n)
               WHERE ST_Contains(f.geom, ST_SetSRID(ST_MakePoint(a.lng, a.lat), 4326))
               ORDER BY a.n) AS anchors
  FROM faces f ORDER BY f.face_no`;

async function loadCandidates(
  client: pg.PoolClient,
  traceId: string,
  requested: SectionInput[] | undefined,
): Promise<Candidate[]> {
  const { rows: stored } = await client.query<{ id: string; name: string; lng: number; lat: number }>(
    `SELECT id, name, ST_X(anchor) AS lng, ST_Y(anchor) AS lat
     FROM trace_sections WHERE trace_id = $1 ORDER BY seq`,
    [traceId],
  );
  if (!requested) return stored.map((s) => ({ id: s.id, name: s.name, anchor: [s.lng, s.lat] }));

  const byId = new Map<string, SectionInput>();
  for (const s of requested) {
    if (s.id === undefined) continue;
    if (byId.has(s.id)) throw new UnprocessableError("A section id is in the list twice.");
    byId.set(s.id, s);
  }
  const storedIds = new Set(stored.map((s) => s.id));
  if ([...byId.keys()].some((id) => !storedIds.has(id))) {
    throw new UnprocessableError("A section id does not belong to this trace.");
  }
  // Stored sections keep their creation order, so the older one still wins a shared face.
  const kept: Candidate[] = stored.flatMap((s) => {
    const r = byId.get(s.id);
    return r ? [{ id: s.id, name: r.name, anchor: r.anchor }] : [];
  });
  const added: Candidate[] = requested
    .filter((s) => s.id === undefined)
    .map((s) => ({ id: null, name: s.name, anchor: s.anchor }));
  return [...kept, ...added];
}

/**
 * Writes the sections of a trace again from the faces of its ring and dividers. `requested` is the section list from
 * the body. When it is undefined, the stored sections stay the candidates. Each face goes to the oldest candidate whose
 * anchor is in it. A face with no candidate gets a new "Section N". Candidates with no face are deleted. The color of a
 * stored section does not change.
 */
export async function syncSections(
  client: pg.PoolClient,
  traceId: string,
  requested: SectionInput[] | undefined,
): Promise<void> {
  const { rows: trace } = await client.query<{ has_dividers: boolean }>(
    "SELECT dividers IS NOT NULL AS has_dividers FROM traces WHERE id = $1",
    [traceId],
  );
  if (!trace[0]?.has_dividers) {
    await client.query("DELETE FROM trace_sections WHERE trace_id = $1", [traceId]);
    return;
  }

  const candidates = await loadCandidates(client, traceId, requested);
  const { rows: faces } = await client.query<FaceRow>(FACES_SQL, [
    traceId,
    candidates.map((c) => c.anchor[0]),
    candidates.map((c) => c.anchor[1]),
  ]);
  const faceOfAnchor: (number | null)[] = candidates.map(() => null);
  faces.forEach((f, faceIndex) => {
    for (const n of f.anchors) faceOfAnchor[n] = faceOfAnchor[n] ?? faceIndex;
  });
  const owners = pickFaceOwners(faceOfAnchor, faces.length);
  const namesInUse = owners.flatMap((o) => (o === null ? [] : [(candidates[o] as Candidate).name]));

  const updates: (Candidate & { id: string; face: FaceRow })[] = [];
  const inserts: (Candidate & { face: FaceRow })[] = [];
  faces.forEach((face, i) => {
    const owner = owners[i];
    const c = owner === null || owner === undefined ? null : (candidates[owner] as Candidate);
    if (c?.id) updates.push({ ...c, id: c.id, face });
    else if (c) inserts.push({ ...c, face });
    else {
      const name = nextSectionName(namesInUse);
      namesInUse.push(name);
      const anchor = (JSON.parse(face.inner_point) as { coordinates: LngLat }).coordinates;
      inserts.push({ id: null, name, anchor, face });
    }
  });

  await client.query("DELETE FROM trace_sections WHERE trace_id = $1 AND NOT (id = ANY($2::uuid[]))", [
    traceId,
    updates.map((u) => u.id),
  ]);
  const columns = (rows: (Candidate & { face: FaceRow })[]) => {
    const rings = rows.map(
      (r) => (JSON.parse(r.face.geojson) as { coordinates: Path[] }).coordinates[0] as Path,
    );
    return [
      rows.map((r) => r.name),
      rows.map((r) => r.anchor[0]),
      rows.map((r) => r.anchor[1]),
      rows.map((r) => r.face.geojson),
      rings.map((ring) => ringAreaM2(ring) / M2_PER_ACRE),
      rings.map(pathDistanceM),
    ];
  };
  if (updates.length) {
    await client.query(
      `UPDATE trace_sections s
       SET name = u.name, anchor = ST_SetSRID(ST_MakePoint(u.lng, u.lat), 4326),
           geom = ST_SetSRID(ST_GeomFromGeoJSON(u.geojson), 4326), area_acres = u.area, perimeter_m = u.perimeter
       FROM unnest($1::uuid[], $2::text[], $3::float8[], $4::float8[], $5::text[], $6::float8[], $7::float8[])
         AS u(id, name, lng, lat, geojson, area, perimeter)
       WHERE s.id = u.id`,
      [updates.map((u) => u.id), ...columns(updates)],
    );
  }
  if (inserts.length) {
    await client.query(
      `INSERT INTO trace_sections (trace_id, name, anchor, geom, area_acres, perimeter_m)
       SELECT $1, i.name, ST_SetSRID(ST_MakePoint(i.lng, i.lat), 4326),
              ST_SetSRID(ST_GeomFromGeoJSON(i.geojson), 4326), i.area, i.perimeter
       FROM unnest($2::text[], $3::float8[], $4::float8[], $5::text[], $6::float8[], $7::float8[])
         WITH ORDINALITY AS i(name, lng, lat, geojson, area, perimeter, n)
       ORDER BY i.n`,
      [traceId, ...columns(inserts)],
    );
  }
}
