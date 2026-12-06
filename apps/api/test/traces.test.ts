import path from "node:path";
import type { Path } from "@map-trace/geo";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { migrate } from "../src/migrate.ts";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Run `make test-api`.");

let pool: pg.Pool;
let app: FastifyInstance;

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: url });
  await migrate(pool, path.resolve(import.meta.dirname, "../migrations"));
  app = buildApp(pool);
});

beforeEach(async () => {
  await pool.query("TRUNCATE traces");
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

const OPEN: Path[] = [
  [
    [-93.1, 44.9],
    [-93.09, 44.9],
  ],
  [
    [-93.08, 44.9],
    [-93.08, 44.91],
    [-93.07, 44.91],
  ],
];
const RING: Path[] = [
  [
    [-93.1, 44.9],
    [-93.09, 44.9],
    [-93.095, 44.91],
    [-93.1, 44.9],
  ],
];

describe("traces API", () => {
  it("creates, reads, updates, lists, and deletes a trace", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/traces",
      payload: { name: "Fence", paths: OPEN },
    });
    expect(created.statusCode).toBe(201);
    const { id, isClosed, areaAcres } = created.json();
    expect(isClosed).toBe(false);
    expect(areaAcres).toBeNull();

    const read = await app.inject({ method: "GET", url: `/api/traces/${id}` });
    expect(read.json().paths).toEqual(OPEN);

    const updated = await app.inject({
      method: "PUT",
      url: `/api/traces/${id}`,
      payload: { name: "Pasture", paths: RING },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ name: "Pasture", isClosed: true, paths: RING });

    const list = await app.inject({ method: "GET", url: "/api/traces" });
    expect(list.json()).toHaveLength(1);
    expect(list.json()[0]).toMatchObject({ id, name: "Pasture", isClosed: true });

    expect((await app.inject({ method: "DELETE", url: `/api/traces/${id}` })).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: `/api/traces/${id}` })).statusCode).toBe(404);
  });

  it("stores distance and acres that agree with PostGIS geography math", async () => {
    const ring = await app.inject({
      method: "POST",
      url: "/api/traces",
      payload: { name: "r", paths: RING },
    });
    const open = await app.inject({
      method: "POST",
      url: "/api/traces",
      payload: { name: "o", paths: OPEN },
    });
    const { rows } = await pool.query<{
      id: string;
      distance_m: number;
      area_acres: number | null;
      pg_length: number;
      pg_area_acres: number;
    }>(
      `SELECT id, distance_m, area_acres,
              ST_Length(geom::geography, true) AS pg_length,
              CASE WHEN is_closed
                THEN ST_Area(ST_MakePolygon(ST_GeometryN(geom, 1))::geography, true) / 4046.8564224
              END AS pg_area_acres
       FROM traces`,
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const r = byId.get(ring.json().id);
    const o = byId.get(open.json().id);
    if (!r || !o) throw new Error("rows missing");
    const within = (a: number, b: number) => expect(Math.abs(a - b) / b).toBeLessThan(1e-4);
    within(r.distance_m, r.pg_length);
    within(r.area_acres as number, r.pg_area_acres);
    within(o.distance_m, o.pg_length);
    expect(o.area_acres).toBeNull();
  });

  it("rejects a ring that crosses itself with 422", async () => {
    const bowTie: Path[] = [
      [
        [0, 0],
        [1, 1],
        [1, 0],
        [0, 1],
        [0, 0],
      ],
    ];
    const res = await app.inject({
      method: "POST",
      url: "/api/traces",
      payload: { name: "x", paths: bowTie },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().message).toBe("Ring crosses itself");
    expect((await pool.query("SELECT count(*)::int AS n FROM traces")).rows[0].n).toBe(0);
  });

  it("rejects bad input with 400", async () => {
    const bad = [
      { name: "", paths: OPEN },
      { name: "a", paths: [] },
      { name: "a", paths: [[[-93.1, 44.9]]] },
      {
        name: "a",
        paths: [
          [
            [-200, 44.9],
            [-93, 44.9],
          ],
        ],
      },
      {
        name: "a",
        paths: [
          [
            [-93.1, 95],
            [-93, 44.9],
          ],
        ],
      },
    ];
    for (const payload of bad) {
      const res = await app.inject({ method: "POST", url: "/api/traces", payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
  });

  it("returns 404 when updating a trace that does not exist", async () => {
    const res = await app.inject({
      method: "PUT",
      url: "/api/traces/00000000-0000-4000-8000-000000000000",
      payload: { name: "a", paths: OPEN },
    });
    expect(res.statusCode).toBe(404);
  });
});
