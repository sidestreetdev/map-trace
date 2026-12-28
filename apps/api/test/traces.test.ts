import path from "node:path";
import { PALETTE } from "@map-trace/core/color";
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
  await pool.query("TRUNCATE traces, trace_groups CASCADE");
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

  it("gives each new trace a palette color, different from the others while the palette lasts", async () => {
    const colors: string[] = [];
    for (let i = 0; i < PALETTE.length; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/api/traces",
        payload: { name: `t${i}`, paths: OPEN },
      });
      expect(res.statusCode).toBe(201);
      colors.push(res.json().color);
    }
    expect(new Set(colors).size).toBe(PALETTE.length);
    for (const c of colors) expect(PALETTE).toContain(c);
  });

  it("stores a given color in lowercase and returns it in the list and on read", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/traces",
      payload: { name: "c", color: "#AbCdEf", paths: OPEN },
    });
    expect(created.json().color).toBe("#abcdef");
    const { id } = created.json();
    expect((await app.inject({ method: "GET", url: `/api/traces/${id}` })).json().color).toBe("#abcdef");
    expect((await app.inject({ method: "GET", url: "/api/traces" })).json()[0].color).toBe("#abcdef");
  });

  it("changes only the color with PATCH and keeps updatedAt", async () => {
    const created = (
      await app.inject({ method: "POST", url: "/api/traces", payload: { name: "c", paths: OPEN } })
    ).json();
    const patched = await app.inject({
      method: "PATCH",
      url: `/api/traces/${created.id}`,
      payload: { color: "#123ABC" },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ color: "#123abc", name: "c", updatedAt: created.updatedAt });
    const read = (await app.inject({ method: "GET", url: `/api/traces/${created.id}` })).json();
    expect(read).toMatchObject({ color: "#123abc", paths: OPEN, updatedAt: created.updatedAt });
  });

  it("keeps the color when PUT has none, and changes it when PUT has one", async () => {
    const { id } = (
      await app.inject({
        method: "POST",
        url: "/api/traces",
        payload: { name: "c", color: "#111111", paths: OPEN },
      })
    ).json();
    const kept = await app.inject({
      method: "PUT",
      url: `/api/traces/${id}`,
      payload: { name: "d", paths: RING },
    });
    expect(kept.json().color).toBe("#111111");
    const changed = await app.inject({
      method: "PUT",
      url: `/api/traces/${id}`,
      payload: { name: "d", color: "#222222", paths: RING },
    });
    expect(changed.json().color).toBe("#222222");
  });

  it("rejects a color that is not #rrggbb with 400", async () => {
    const { id } = (
      await app.inject({
        method: "POST",
        url: "/api/traces",
        payload: { name: "c", color: "#111111", paths: OPEN },
      })
    ).json();
    for (const color of ["red", "#12345", "#1234567", "123456", "#gggggg", ""]) {
      const post = await app.inject({
        method: "POST",
        url: "/api/traces",
        payload: { name: "c", color, paths: OPEN },
      });
      expect(post.statusCode, `POST ${color}`).toBe(400);
      const patch = await app.inject({ method: "PATCH", url: `/api/traces/${id}`, payload: { color } });
      expect(patch.statusCode, `PATCH ${color}`).toBe(400);
    }
    expect((await app.inject({ method: "GET", url: `/api/traces/${id}` })).json().color).toBe("#111111");
  });

  it("changes nothing but the color with PATCH, even when the body has other fields", async () => {
    const { id } = (
      await app.inject({ method: "POST", url: "/api/traces", payload: { name: "c", paths: OPEN } })
    ).json();
    // Fastify drops unknown fields (removeAdditional), so this succeeds and only the color changes.
    const res = await app.inject({
      method: "PATCH",
      url: `/api/traces/${id}`,
      payload: { color: "#222222", name: "x" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: "c", color: "#222222" });
  });

  it("returns 404 when changing the color of a trace that does not exist", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: "/api/traces/00000000-0000-4000-8000-000000000000",
      payload: { color: "#123456" },
    });
    expect(res.statusCode).toBe(404);
  });

  describe("POST /api/traces/summary", () => {
    const square = (west: number, south: number, size: number): Path[] => [
      [
        [west, south],
        [west + size, south],
        [west + size, south + size],
        [west, south + size],
        [west, south],
      ],
    ];
    const make = async (name: string, paths: Path[]) =>
      (await app.inject({ method: "POST", url: "/api/traces", payload: { name, paths } })).json() as {
        id: string;
        distanceM: number;
        areaAcres: number | null;
      };
    const summarize = (ids: string[]) =>
      app.inject({ method: "POST", url: "/api/traces/summary", payload: { ids } });
    const near = (actual: number, expected: number) =>
      expect(Math.abs(actual - expected) / expected).toBeLessThan(1e-4);

    it("gives covered = sum for two rings that do not touch", async () => {
      const a = await make("a", square(-93.1, 44.9, 0.01));
      const b = await make("b", square(-93.05, 44.9, 0.02));
      const res = await summarize([a.id, b.id]);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.count).toBe(2);
      near(body.distanceM, a.distanceM + b.distanceM);
      near(body.summedAcres, (a.areaAcres as number) + (b.areaAcres as number));
      near(body.coveredAcres, (a.areaAcres as number) + (b.areaAcres as number));
    });

    it("counts a ring inside another ring once", async () => {
      const outer = await make("outer", square(-93.1, 44.9, 0.02));
      const inner = await make("inner", square(-93.095, 44.905, 0.005));
      const body = (await summarize([outer.id, inner.id])).json();
      near(body.coveredAcres, outer.areaAcres as number);
      near(body.summedAcres, (outer.areaAcres as number) + (inner.areaAcres as number));
      expect(body.summedAcres - body.coveredAcres).toBeGreaterThan(0.01);
      near(body.distanceM, outer.distanceM + inner.distanceM);
    });

    it("counts only the overlap once for two rings that partly overlap", async () => {
      // Two 0.01° squares that share the east half of the first and the west half of the second.
      const a = await make("a", square(-93.1, 44.9, 0.01));
      const b = await make("b", square(-93.095, 44.9, 0.01));
      const body = (await summarize([a.id, b.id])).json();
      // The union is a 0.015° wide rectangle, which is 1.5 times one square.
      near(body.coveredAcres, (a.areaAcres as number) * 1.5);
    });

    it("adds the distance of an open trace but no area", async () => {
      const ring = await make("ring", square(-93.1, 44.9, 0.01));
      const open = await make("open", OPEN);
      const both = (await summarize([ring.id, open.id])).json();
      expect(both.count).toBe(2);
      near(both.distanceM, ring.distanceM + open.distanceM);
      near(both.coveredAcres, ring.areaAcres as number);
      near(both.summedAcres, ring.areaAcres as number);

      const only = (await summarize([open.id])).json();
      expect(only).toEqual({
        count: 1,
        distanceM: open.distanceM,
        summedAcres: null,
        coveredAcres: null,
        coveredDistanceM: expect.closeTo(open.distanceM, 3),
      });
    });

    it("ignores ids that match no trace", async () => {
      const a = await make("a", square(-93.1, 44.9, 0.01));
      const body = (await summarize([a.id, "00000000-0000-4000-8000-000000000000"])).json();
      expect(body.count).toBe(1);
      near(body.coveredAcres, a.areaAcres as number);

      const none = (await summarize(["00000000-0000-4000-8000-000000000000"])).json();
      expect(none).toEqual({
        count: 0,
        distanceM: 0,
        summedAcres: null,
        coveredAcres: null,
        coveredDistanceM: 0,
      });
    });

    it("rejects bad bodies with 400", async () => {
      const id = "00000000-0000-4000-8000-000000000000";
      const bad: unknown[] = [
        {},
        { ids: [] },
        { ids: "x" },
        { ids: ["not-a-uuid"] },
        { ids: [1] },
        { ids: [id, id] },
        {
          ids: Array.from(
            { length: 1001 },
            (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
          ),
        },
      ];
      for (const payload of bad) {
        const res = await app.inject({
          method: "POST",
          url: "/api/traces/summary",
          payload: payload as object,
        });
        expect(res.statusCode, JSON.stringify(payload).slice(0, 80)).toBe(400);
      }
    });
  });

  describe("PUT /api/traces/order", () => {
    const create = async (name: string) => {
      const res = await app.inject({ method: "POST", url: "/api/traces", payload: { name, paths: OPEN } });
      return res.json() as { id: string; position: number; updatedAt: string };
    };
    const reorder = (ids: string[]) =>
      app.inject({ method: "PUT", url: "/api/traces/order", payload: { ids } });
    const idsByPosition = async () => {
      const list: { id: string; position: number }[] = (
        await app.inject({ method: "GET", url: "/api/traces" })
      ).json();
      return list.sort((a, b) => a.position - b.position).map((t) => t.id);
    };

    it("puts a new trace above every existing trace", async () => {
      const first = await create("First");
      const second = await create("Second");

      expect(await idsByPosition()).toEqual([second.id, first.id]);
    });

    it("stores the given order as positions 0 to n-1", async () => {
      const a = await create("A");
      const b = await create("B");
      const c = await create("C");

      const res = await reorder([b.id, c.id, a.id]);

      expect(res.statusCode).toBe(204);
      const list: { id: string; position: number }[] = (
        await app.inject({ method: "GET", url: "/api/traces" })
      ).json();
      expect(Object.fromEntries(list.map((t) => [t.id, t.position]))).toEqual({
        [b.id]: 0,
        [c.id]: 1,
        [a.id]: 2,
      });
    });

    it("puts a trace made after a reorder at the top", async () => {
      const a = await create("A");
      const b = await create("B");
      await reorder([a.id, b.id]);

      const c = await create("C");

      expect(await idsByPosition()).toEqual([c.id, a.id, b.id]);
    });

    it("keeps updatedAt", async () => {
      const a = await create("A");
      const b = await create("B");

      await reorder([a.id, b.id]);

      const read = (await app.inject({ method: "GET", url: `/api/traces/${a.id}` })).json();
      expect(read.updatedAt).toBe(a.updatedAt);
    });

    it("ignores ids that match no trace", async () => {
      const a = await create("A");
      const b = await create("B");

      const res = await reorder(["00000000-0000-4000-8000-000000000000", a.id, b.id]);

      expect(res.statusCode).toBe(204);
      expect(await idsByPosition()).toEqual([a.id, b.id]);
    });

    it("rejects bad bodies with 400", async () => {
      const id = "00000000-0000-4000-8000-000000000000";
      const bad: unknown[] = [{}, { ids: [] }, { ids: "x" }, { ids: ["not-a-uuid"] }, { ids: [id, id] }];
      for (const payload of bad) {
        const res = await app.inject({ method: "PUT", url: "/api/traces/order", payload: payload as object });
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      }
    });
  });
});
