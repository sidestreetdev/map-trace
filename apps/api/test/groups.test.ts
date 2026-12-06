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
];
const MISSING = "00000000-0000-4000-8000-000000000000";

async function makeTrace(name: string) {
  const res = await app.inject({ method: "POST", url: "/api/traces", payload: { name, paths: OPEN } });
  expect(res.statusCode).toBe(201);
  return res.json() as { id: string; groupId: string | null; updatedAt: string };
}

async function makeGroup(name: string) {
  const res = await app.inject({ method: "POST", url: "/api/groups", payload: { name } });
  expect(res.statusCode).toBe(201);
  return res.json() as { id: string; name: string };
}

const setGroup = (traceId: string, groupId: string | null) =>
  app.inject({ method: "PATCH", url: `/api/traces/${traceId}`, payload: { groupId } });

const listTraces = async () =>
  (await app.inject({ method: "GET", url: "/api/traces" })).json() as {
    id: string;
    groupId: string | null;
  }[];

describe("groups API", () => {
  it("creates groups and lists them by name, ignoring case", async () => {
    const b = await makeGroup("beta");
    const a = await makeGroup("Alpha");
    expect(a).toMatchObject({ name: "Alpha" });
    expect(a.id).toMatch(/^[0-9a-f-]{36}$/);
    const list = (await app.inject({ method: "GET", url: "/api/groups" })).json();
    expect(list.map((g: { id: string }) => g.id)).toEqual([a.id, b.id]);
  });

  it("renames a group", async () => {
    const g = await makeGroup("Farm");
    const res = await app.inject({
      method: "PATCH",
      url: `/api/groups/${g.id}`,
      payload: { name: "North farm" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: g.id, name: "North farm" });
    const list = (await app.inject({ method: "GET", url: "/api/groups" })).json();
    expect(list).toMatchObject([{ id: g.id, name: "North farm" }]);
  });

  it("returns 404 for a rename or delete of a group that does not exist", async () => {
    const rename = await app.inject({
      method: "PATCH",
      url: `/api/groups/${MISSING}`,
      payload: { name: "x" },
    });
    expect(rename.statusCode).toBe(404);
    const del = await app.inject({ method: "DELETE", url: `/api/groups/${MISSING}` });
    expect(del.statusCode).toBe(404);
  });

  it("rejects an empty or too long name with 400", async () => {
    for (const name of ["", "x".repeat(201)]) {
      expect((await app.inject({ method: "POST", url: "/api/groups", payload: { name } })).statusCode).toBe(
        400,
      );
    }
    const g = await makeGroup("ok");
    const res = await app.inject({ method: "PATCH", url: `/api/groups/${g.id}`, payload: { name: "" } });
    expect(res.statusCode).toBe(400);
  });

  it("assigns a trace to a group and unassigns it", async () => {
    const t = await makeTrace("Fence");
    expect(t.groupId).toBeNull();
    const g = await makeGroup("Farm");

    const assigned = await setGroup(t.id, g.id);
    expect(assigned.statusCode).toBe(200);
    expect(assigned.json().groupId).toBe(g.id);
    expect(await listTraces()).toMatchObject([{ id: t.id, groupId: g.id }]);
    expect((await app.inject({ method: "GET", url: `/api/traces/${t.id}` })).json().groupId).toBe(g.id);

    const unassigned = await setGroup(t.id, null);
    expect(unassigned.statusCode).toBe(200);
    expect(unassigned.json().groupId).toBeNull();
    expect(await listTraces()).toMatchObject([{ id: t.id, groupId: null }]);
  });

  it("moves a trace from one group to another, so it is in one group only", async () => {
    const t = await makeTrace("Fence");
    const a = await makeGroup("A");
    const b = await makeGroup("B");
    await setGroup(t.id, a.id);
    expect((await setGroup(t.id, b.id)).json().groupId).toBe(b.id);
  });

  it("keeps the color and updatedAt when the group changes, and keeps the group when the color changes", async () => {
    const t = await makeTrace("Fence");
    const g = await makeGroup("Farm");
    const assigned = (await setGroup(t.id, g.id)).json();
    expect(assigned).toMatchObject({ updatedAt: t.updatedAt });
    const recolored = await app.inject({
      method: "PATCH",
      url: `/api/traces/${t.id}`,
      payload: { color: "#123456" },
    });
    expect(recolored.json()).toMatchObject({ color: "#123456", groupId: g.id, updatedAt: t.updatedAt });
  });

  it("returns 404 when assigning to a group that does not exist", async () => {
    const t = await makeTrace("Fence");
    const res = await setGroup(t.id, MISSING);
    expect(res.statusCode).toBe(404);
    expect(res.json().message).toBe("Group not found");
    expect(await listTraces()).toMatchObject([{ id: t.id, groupId: null }]);
  });

  it("rejects a PATCH with neither color nor groupId, or a bad group id, with 400", async () => {
    const t = await makeTrace("Fence");
    for (const payload of [{}, { groupId: "nope" }, { groupId: 5 }]) {
      const res = await app.inject({ method: "PATCH", url: `/api/traces/${t.id}`, payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
  });

  it("deletes a group and keeps its traces, which become ungrouped", async () => {
    const t1 = await makeTrace("Fence");
    const t2 = await makeTrace("Field");
    const g = await makeGroup("Farm");
    await setGroup(t1.id, g.id);
    await setGroup(t2.id, g.id);

    const del = await app.inject({ method: "DELETE", url: `/api/groups/${g.id}` });
    expect(del.statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: "/api/groups" })).json()).toEqual([]);
    const traces = await listTraces();
    expect(traces).toHaveLength(2);
    expect(traces.every((t) => t.groupId === null)).toBe(true);
  });
});
