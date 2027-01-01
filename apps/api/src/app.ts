import { pickColor } from "@map-trace/core/color";
import {
  DIVIDER_PROBLEM_MESSAGES,
  findDividerProblem,
  type Measurement,
  measure,
  type Path,
  traceDistanceM,
} from "@map-trace/geo";
import Fastify, { type FastifyInstance } from "fastify";
import type pg from "pg";
import { NotFoundError, type SectionInput, syncSections, UnprocessableError } from "./sections.ts";

const point = {
  type: "array",
  minItems: 2,
  maxItems: 2,
  items: [
    { type: "number", minimum: -180, maximum: 180 },
    { type: "number", minimum: -90, maximum: 90 },
  ],
  additionalItems: false,
} as const;

const color = { type: "string", pattern: "^#[0-9a-fA-F]{6}$" } as const;
const uuid = { type: "string", format: "uuid" } as const;

const traceBody = {
  type: "object",
  required: ["name", "paths"],
  additionalProperties: false,
  properties: {
    name: { type: "string", minLength: 1, maxLength: 200 },
    color,
    paths: {
      type: "array",
      minItems: 1,
      maxItems: 500,
      items: { type: "array", minItems: 2, maxItems: 10000, items: point },
    },
    // Divider rules (see findDividerProblem) give 422, the same as the closed-ring rule, so the schema checks only
    // the shape here.
    dividers: {
      type: "array",
      maxItems: 500,
      items: { type: "array", maxItems: 10000, items: point },
    },
    sections: {
      type: "array",
      maxItems: 1000,
      items: {
        type: "object",
        required: ["name", "anchor"],
        additionalProperties: false,
        properties: { id: uuid, name: { type: "string", minLength: 1, maxLength: 200 }, anchor: point },
      },
    },
  },
} as const;

const tracePatchBody = {
  type: "object",
  additionalProperties: false,
  anyOf: [{ required: ["color"] }, { required: ["groupId"] }],
  properties: {
    color,
    groupId: { anyOf: [{ type: "string", format: "uuid" }, { type: "null" }] },
  },
} as const;

const sectionPatchBody = {
  type: "object",
  required: ["color"],
  additionalProperties: false,
  // One list of types, not anyOf: with anyOf, Fastify changes "" to null, and a bad color then resets the section.
  properties: { color: { ...color, type: ["string", "null"] } },
} as const;

const groupBody = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: { name: { type: "string", minLength: 1, maxLength: 200 } },
} as const;

const idParams = {
  type: "object",
  required: ["id"],
  properties: { id: { type: "string", format: "uuid" } },
} as const;

const sectionParams = {
  type: "object",
  required: ["id", "sectionId"],
  properties: { id: uuid, sectionId: uuid },
} as const;

const summaryBody = {
  type: "object",
  required: ["ids"],
  additionalProperties: false,
  properties: {
    ids: {
      type: "array",
      minItems: 1,
      maxItems: 1000,
      uniqueItems: true,
      items: { type: "string", format: "uuid" },
    },
  },
} as const;

const orderBody = {
  type: "object",
  required: ["ids"],
  additionalProperties: false,
  properties: {
    ids: {
      type: "array",
      minItems: 1,
      maxItems: 10000,
      uniqueItems: true,
      items: { type: "string", format: "uuid" },
    },
  },
} as const;

interface TraceBody {
  name: string;
  color?: string;
  paths: Path[];
  dividers?: Path[];
  sections?: SectionInput[];
}

interface SectionDto {
  id: string;
  name: string;
  color: string | null;
  areaAcres: number;
  perimeterM: number;
  anchor?: [number, number];
  ring?: Path;
}

interface TraceRow {
  id: string;
  name: string;
  color: string;
  group_id: string | null;
  is_closed: boolean;
  distance_m: number;
  area_acres: number | null;
  position: number;
  created_at: Date;
  updated_at: Date;
  geojson?: string;
  dividers_geojson?: string | null;
  sections?: SectionDto[];
}

const COLUMNS =
  "id, name, color, group_id, is_closed, distance_m, area_acres, position, created_at, updated_at";
const SECTIONS = `COALESCE((
  SELECT json_agg(json_build_object('id', s.id, 'name', s.name, 'color', s.color, 'areaAcres', s.area_acres,
                                    'perimeterM', s.perimeter_m) ORDER BY s.seq)
  FROM trace_sections s WHERE s.trace_id = traces.id), '[]'::json) AS sections`;
// 15 digits keeps the stored doubles exact, so a closed ring stays closed on the way back, and a divider end stays
// equal to its ring vertex.
const WITH_GEOM = `${COLUMNS}, ST_AsGeoJSON(geom, 15) AS geojson, ST_AsGeoJSON(dividers, 15) AS dividers_geojson,
  COALESCE((
    SELECT json_agg(json_build_object('id', s.id, 'name', s.name, 'color', s.color, 'areaAcres', s.area_acres,
                                      'perimeterM', s.perimeter_m,
                                      'anchor', ST_AsGeoJSON(s.anchor, 15)::json -> 'coordinates',
                                      'ring', ST_AsGeoJSON(s.geom, 15)::json -> 'coordinates' -> 0) ORDER BY s.seq)
    FROM trace_sections s WHERE s.trace_id = traces.id), '[]'::json) AS sections`;

function toDto(row: TraceRow) {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    groupId: row.group_id,
    isClosed: row.is_closed,
    distanceM: row.distance_m,
    areaAcres: row.area_acres,
    position: row.position,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    ...(row.sections ? { sections: row.sections } : {}),
    ...(row.geojson
      ? {
          paths: (JSON.parse(row.geojson) as { coordinates: Path[] }).coordinates,
          dividers: row.dividers_geojson
            ? (JSON.parse(row.dividers_geojson) as { coordinates: Path[] }).coordinates
            : [],
        }
      : {}),
  };
}

interface GroupRow {
  id: string;
  name: string;
  created_at: Date;
}

const GROUP_COLUMNS = "id, name, created_at";

function groupDto(row: GroupRow) {
  return { id: row.id, name: row.name, createdAt: row.created_at.toISOString() };
}

function isForeignKeyError(err: unknown) {
  return (err as { code?: string }).code === "23503";
}

/** The stored numbers of a trace. The distance is the total fence: the paths plus the dividers. */
function measureOrReject(body: TraceBody): Measurement {
  const m = measure(body.paths);
  if (m.kind === "self-intersecting") throw new UnprocessableError("Ring crosses itself");
  const dividers = body.dividers ?? [];
  const problem = findDividerProblem(m.kind === "closed" ? (body.paths[0] as Path) : null, dividers);
  if (problem) throw new UnprocessableError(DIVIDER_PROBLEM_MESSAGES[problem]);
  return { ...m, distanceM: m.distanceM + traceDistanceM(dividers) };
}

function geomParam(paths: Path[]) {
  return JSON.stringify({ type: "MultiLineString", coordinates: paths });
}

function dividersParam(dividers: Path[] | undefined) {
  return dividers?.length ? geomParam(dividers) : null;
}

async function inTransaction<T>(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function fetchTrace(db: pg.Pool | pg.PoolClient, id: string): Promise<TraceRow | undefined> {
  const { rows } = await db.query<TraceRow>(`SELECT ${WITH_GEOM} FROM traces WHERE id = $1`, [id]);
  return rows[0];
}

export function buildApp(pool: pg.Pool, opts: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false });

  app.get("/api/health", async () => {
    await pool.query("SELECT 1");
    return { ok: true };
  });

  app.get("/api/traces", async () => {
    const { rows } = await pool.query<TraceRow>(
      `SELECT ${COLUMNS}, ${SECTIONS} FROM traces ORDER BY updated_at DESC`,
    );
    return rows.map(toDto);
  });

  app.get<{ Params: { id: string } }>(
    "/api/traces/:id",
    { schema: { params: idParams } },
    async (req, reply) => {
      const row = await fetchTrace(pool, req.params.id);
      if (!row) return reply.code(404).send({ message: "Trace not found" });
      return toDto(row);
    },
  );

  app.post<{ Body: TraceBody }>("/api/traces", { schema: { body: traceBody } }, async (req, reply) => {
    const m = measureOrReject(req.body);
    const used = (await pool.query<{ color: string }>("SELECT DISTINCT color FROM traces")).rows;
    const c = req.body.color?.toLowerCase() ?? pickColor(used.map((r) => r.color));
    const row = await inTransaction(pool, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO traces (name, color, geom, is_closed, distance_m, area_acres, dividers)
         VALUES ($1, $2, ST_SetSRID(ST_GeomFromGeoJSON($3), 4326), $4, $5, $6,
                 ST_SetSRID(ST_GeomFromGeoJSON($7), 4326))
         RETURNING id`,
        [
          req.body.name,
          c,
          geomParam(req.body.paths),
          m.kind === "closed",
          m.distanceM,
          m.areaAcres,
          dividersParam(req.body.dividers),
        ],
      );
      const id = (rows[0] as { id: string }).id;
      await syncSections(client, id, req.body.sections);
      return fetchTrace(client, id);
    });
    return reply.code(201).send(toDto(row as TraceRow));
  });

  app.put<{ Params: { id: string }; Body: TraceBody }>(
    "/api/traces/:id",
    { schema: { params: idParams, body: traceBody } },
    async (req, reply) => {
      const m = measureOrReject(req.body);
      const row = await inTransaction(pool, async (client) => {
        const { rowCount } = await client.query(
          `UPDATE traces
           SET name = $2, geom = ST_SetSRID(ST_GeomFromGeoJSON($3), 4326), is_closed = $4,
               distance_m = $5, area_acres = $6, color = COALESCE($7, color),
               dividers = ST_SetSRID(ST_GeomFromGeoJSON($8), 4326), updated_at = now()
           WHERE id = $1`,
          [
            req.params.id,
            req.body.name,
            geomParam(req.body.paths),
            m.kind === "closed",
            m.distanceM,
            m.areaAcres,
            req.body.color?.toLowerCase() ?? null,
            dividersParam(req.body.dividers),
          ],
        );
        if (!rowCount) return null;
        await syncSections(client, req.params.id, req.body.sections);
        return fetchTrace(client, req.params.id);
      });
      if (!row) return reply.code(404).send({ message: "Trace not found" });
      return toDto(row);
    },
  );

  // Ids can name traces or sections. Ids that match nothing are ignored, so a trace deleted in another tab does not
  // break the totals. The unions run in the plane on lon/lat, then area and length are measured on the ellipsoid. At
  // field scale the difference to a true geodesic union is far below what the UI shows. Sections share exact
  // coordinates with their ring and dividers, so the union of the linework counts a shared fence once.
  app.post<{ Body: { ids: string[] } }>(
    "/api/traces/summary",
    { schema: { body: summaryBody } },
    async (req) => {
      const { rows } = await pool.query<{
        count: number;
        distance_m: number;
        summed_acres: number | null;
        covered_acres: number | null;
        covered_distance_m: number;
      }>(
        `WITH items AS (
           SELECT distance_m, area_acres,
                  CASE WHEN is_closed THEN ST_MakePolygon(ST_GeometryN(geom, 1)) END AS area_geom,
                  CASE WHEN dividers IS NULL THEN geom ELSE ST_CollectionExtract(ST_Collect(geom, dividers), 2) END
                    AS line_geom
           FROM traces WHERE id = ANY($1::uuid[])
           UNION ALL
           SELECT perimeter_m, area_acres, geom, ST_Boundary(geom)
           FROM trace_sections WHERE id = ANY($1::uuid[])
         )
         SELECT count(*)::int AS count,
                COALESCE(sum(distance_m), 0) AS distance_m,
                sum(area_acres) AS summed_acres,
                ST_Area(ST_Union(area_geom)::geography, true) / 4046.8564224 AS covered_acres,
                COALESCE(ST_Length(ST_Union(line_geom)::geography, true), 0) AS covered_distance_m
         FROM items`,
        [req.body.ids],
      );
      const r = rows[0] as NonNullable<(typeof rows)[number]>;
      return {
        count: r.count,
        distanceM: r.distance_m,
        summedAcres: r.summed_acres,
        coveredAcres: r.covered_acres,
        coveredDistanceM: r.covered_distance_m,
      };
    },
  );

  // The browser sends every id in the new order, so the positions become 0..n-1 with no gaps or ties.
  // The order is a view choice, not an edit, so updated_at stays the same. Ids that match no trace are ignored.
  app.put<{ Body: { ids: string[] } }>(
    "/api/traces/order",
    { schema: { body: orderBody } },
    async (req, reply) => {
      await pool.query(
        `UPDATE traces t SET position = o.n - 1
         FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, n)
         WHERE t.id = o.id`,
        [req.body.ids],
      );
      return reply.code(204).send();
    },
  );

  // Color and group only, so the list can change them without the points. Both are list choices, not edits of the
  // trace, so updated_at (and with it the list order) stays the same.
  app.patch<{ Params: { id: string }; Body: { color?: string; groupId?: string | null } }>(
    "/api/traces/:id",
    { schema: { params: idParams, body: tracePatchBody } },
    async (req, reply) => {
      const { color, groupId } = req.body;
      try {
        const { rows } = await pool.query<TraceRow>(
          `UPDATE traces
           SET color = COALESCE($2, color),
               group_id = CASE WHEN $3 THEN $4::uuid ELSE group_id END
           WHERE id = $1 RETURNING ${COLUMNS}`,
          [req.params.id, color?.toLowerCase() ?? null, groupId !== undefined, groupId ?? null],
        );
        if (!rows[0]) return reply.code(404).send({ message: "Trace not found" });
        return toDto(rows[0]);
      } catch (err) {
        if (isForeignKeyError(err)) return reply.code(404).send({ message: "Group not found" });
        throw err;
      }
    },
  );

  // A section is a part of the trace, so a change of its color is an edit of the trace and sets updated_at.
  app.patch<{ Params: { id: string; sectionId: string }; Body: { color: string | null } }>(
    "/api/traces/:id/sections/:sectionId",
    { schema: { params: sectionParams, body: sectionPatchBody } },
    async (req) => {
      const { id, sectionId } = req.params;
      const row = await inTransaction(pool, async (client) => {
        // The trace comes first, the same as in PUT, so the two cannot wait for each other.
        const trace = await client.query("UPDATE traces SET updated_at = now() WHERE id = $1", [id]);
        if (!trace.rowCount) throw new NotFoundError("Trace not found");
        const section = await client.query(
          "UPDATE trace_sections SET color = $3 WHERE id = $2 AND trace_id = $1",
          [id, sectionId, req.body.color?.toLowerCase() ?? null],
        );
        if (!section.rowCount) throw new NotFoundError("Section not found");
        const { rows } = await client.query<TraceRow>(
          `SELECT ${COLUMNS}, ${SECTIONS} FROM traces WHERE id = $1`,
          [id],
        );
        return rows[0] as TraceRow;
      });
      return toDto(row);
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/traces/:id",
    { schema: { params: idParams } },
    async (req, reply) => {
      const { rowCount } = await pool.query("DELETE FROM traces WHERE id = $1", [req.params.id]);
      if (!rowCount) return reply.code(404).send({ message: "Trace not found" });
      return reply.code(204).send();
    },
  );

  app.get("/api/groups", async () => {
    const { rows } = await pool.query<GroupRow>(
      `SELECT ${GROUP_COLUMNS} FROM trace_groups ORDER BY lower(name), id`,
    );
    return rows.map(groupDto);
  });

  app.post<{ Body: { name: string } }>("/api/groups", { schema: { body: groupBody } }, async (req, reply) => {
    const { rows } = await pool.query<GroupRow>(
      `INSERT INTO trace_groups (name) VALUES ($1) RETURNING ${GROUP_COLUMNS}`,
      [req.body.name],
    );
    return reply.code(201).send(groupDto(rows[0] as GroupRow));
  });

  app.patch<{ Params: { id: string }; Body: { name: string } }>(
    "/api/groups/:id",
    { schema: { params: idParams, body: groupBody } },
    async (req, reply) => {
      const { rows } = await pool.query<GroupRow>(
        `UPDATE trace_groups SET name = $2 WHERE id = $1 RETURNING ${GROUP_COLUMNS}`,
        [req.params.id, req.body.name],
      );
      if (!rows[0]) return reply.code(404).send({ message: "Group not found" });
      return groupDto(rows[0]);
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/groups/:id",
    { schema: { params: idParams } },
    async (req, reply) => {
      const { rowCount } = await pool.query("DELETE FROM trace_groups WHERE id = $1", [req.params.id]);
      if (!rowCount) return reply.code(404).send({ message: "Group not found" });
      return reply.code(204).send();
    },
  );

  return app;
}
