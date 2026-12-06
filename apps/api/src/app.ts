import { measure, type Path } from "@map-trace/geo";
import Fastify, { type FastifyInstance } from "fastify";
import type pg from "pg";
import { pickColor } from "./color.ts";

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
  },
} as const;

const colorBody = {
  type: "object",
  required: ["color"],
  additionalProperties: false,
  properties: { color },
} as const;

const idParams = {
  type: "object",
  required: ["id"],
  properties: { id: { type: "string", format: "uuid" } },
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

interface TraceBody {
  name: string;
  color?: string;
  paths: Path[];
}

interface TraceRow {
  id: string;
  name: string;
  color: string;
  is_closed: boolean;
  distance_m: number;
  area_acres: number | null;
  created_at: Date;
  updated_at: Date;
  geojson?: string;
}

const COLUMNS = "id, name, color, is_closed, distance_m, area_acres, created_at, updated_at";
// 15 digits keeps the stored doubles exact, so a closed ring stays closed on the way back.
const WITH_GEOM = `${COLUMNS}, ST_AsGeoJSON(geom, 15) AS geojson`;

function toDto(row: TraceRow) {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    isClosed: row.is_closed,
    distanceM: row.distance_m,
    areaAcres: row.area_acres,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    ...(row.geojson ? { paths: (JSON.parse(row.geojson) as { coordinates: Path[] }).coordinates } : {}),
  };
}

function measureOrReject(body: TraceBody) {
  const m = measure(body.paths);
  if (m.kind === "self-intersecting") {
    const err = new Error("Ring crosses itself") as Error & { statusCode: number };
    err.statusCode = 422;
    throw err;
  }
  return m;
}

function geomParam(paths: Path[]) {
  return JSON.stringify({ type: "MultiLineString", coordinates: paths });
}

export function buildApp(pool: pg.Pool, opts: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false });

  app.get("/api/health", async () => {
    await pool.query("SELECT 1");
    return { ok: true };
  });

  app.get("/api/traces", async () => {
    const { rows } = await pool.query<TraceRow>(`SELECT ${COLUMNS} FROM traces ORDER BY updated_at DESC`);
    return rows.map(toDto);
  });

  app.get<{ Params: { id: string } }>(
    "/api/traces/:id",
    { schema: { params: idParams } },
    async (req, reply) => {
      const { rows } = await pool.query<TraceRow>(`SELECT ${WITH_GEOM} FROM traces WHERE id = $1`, [
        req.params.id,
      ]);
      if (!rows[0]) return reply.code(404).send({ message: "Trace not found" });
      return toDto(rows[0]);
    },
  );

  app.post<{ Body: TraceBody }>("/api/traces", { schema: { body: traceBody } }, async (req, reply) => {
    const m = measureOrReject(req.body);
    const used = (await pool.query<{ color: string }>("SELECT DISTINCT color FROM traces")).rows;
    const c = req.body.color?.toLowerCase() ?? pickColor(used.map((r) => r.color));
    const { rows } = await pool.query<TraceRow>(
      `INSERT INTO traces (name, color, geom, is_closed, distance_m, area_acres)
       VALUES ($1, $2, ST_SetSRID(ST_GeomFromGeoJSON($3), 4326), $4, $5, $6)
       RETURNING ${WITH_GEOM}`,
      [req.body.name, c, geomParam(req.body.paths), m.kind === "closed", m.distanceM, m.areaAcres],
    );
    return reply.code(201).send(toDto(rows[0] as TraceRow));
  });

  app.put<{ Params: { id: string }; Body: TraceBody }>(
    "/api/traces/:id",
    { schema: { params: idParams, body: traceBody } },
    async (req, reply) => {
      const m = measureOrReject(req.body);
      const { rows } = await pool.query<TraceRow>(
        `UPDATE traces
         SET name = $2, geom = ST_SetSRID(ST_GeomFromGeoJSON($3), 4326), is_closed = $4,
             distance_m = $5, area_acres = $6, color = COALESCE($7, color), updated_at = now()
         WHERE id = $1
         RETURNING ${WITH_GEOM}`,
        [
          req.params.id,
          req.body.name,
          geomParam(req.body.paths),
          m.kind === "closed",
          m.distanceM,
          m.areaAcres,
          req.body.color?.toLowerCase() ?? null,
        ],
      );
      if (!rows[0]) return reply.code(404).send({ message: "Trace not found" });
      return toDto(rows[0]);
    },
  );

  // Ids that match no trace are ignored, so a trace deleted in another tab does not break the totals.
  // The union runs in the plane on lon/lat, then the area is measured on the ellipsoid. At field scale the
  // difference to a true geodesic union is far below the 0.01 ac the UI cares about.
  app.post<{ Body: { ids: string[] } }>(
    "/api/traces/summary",
    { schema: { body: summaryBody } },
    async (req) => {
      const { rows } = await pool.query<{
        count: number;
        distance_m: number;
        summed_acres: number | null;
        covered_acres: number | null;
      }>(
        `SELECT count(*)::int AS count,
                COALESCE(sum(distance_m), 0) AS distance_m,
                sum(area_acres) AS summed_acres,
                ST_Area(ST_Union(CASE WHEN is_closed THEN ST_MakePolygon(ST_GeometryN(geom, 1)) END)::geography, true)
                  / 4046.8564224 AS covered_acres
         FROM traces WHERE id = ANY($1::uuid[])`,
        [req.body.ids],
      );
      const r = rows[0] as NonNullable<(typeof rows)[number]>;
      return {
        count: r.count,
        distanceM: r.distance_m,
        summedAcres: r.summed_acres,
        coveredAcres: r.covered_acres,
      };
    },
  );

  // Color only, so the list can change it without the points. A color is a view choice, not an edit of the trace,
  // so updated_at (and with it the list order) stays the same.
  app.patch<{ Params: { id: string }; Body: { color: string } }>(
    "/api/traces/:id",
    { schema: { params: idParams, body: colorBody } },
    async (req, reply) => {
      const { rows } = await pool.query<TraceRow>(
        `UPDATE traces SET color = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
        [req.params.id, req.body.color.toLowerCase()],
      );
      if (!rows[0]) return reply.code(404).send({ message: "Trace not found" });
      return toDto(rows[0]);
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

  return app;
}
