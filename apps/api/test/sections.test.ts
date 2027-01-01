import path from "node:path";
import { type LngLat, type Path, pathDistanceM } from "@map-trace/geo";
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

// A square near Boulder, CO, about 68 m by 67 m, with the middle of each side as a vertex too, so dividers can end there.
const SW: LngLat = [-105, 40];
const S: LngLat = [-104.9996, 40];
const SE: LngLat = [-104.9992, 40];
const E: LngLat = [-104.9992, 40.0003];
const NE: LngLat = [-104.9992, 40.0006];
const N: LngLat = [-104.9996, 40.0006];
const NW: LngLat = [-105, 40.0006];
const W: LngLat = [-105, 40.0003];
const CENTER: LngLat = [-104.9996, 40.0003];
const RING: Path = [SW, S, SE, E, NE, N, NW, W, SW];

interface Section {
  id: string;
  name: string;
  color: string | null;
  areaAcres: number;
  perimeterM: number;
  anchor: LngLat;
  ring: Path;
}
interface Trace {
  id: string;
  updatedAt: string;
  distanceM: number;
  areaAcres: number;
  dividers: Path[];
  sections: Section[];
}

const relClose = (actual: number, expected: number, rel = 1e-9) =>
  expect(Math.abs(actual - expected) / expected).toBeLessThan(rel);

const create = (dividers?: Path[]) =>
  app.inject({ method: "POST", url: "/api/traces", payload: { name: "Farm", paths: [RING], dividers } });

const createOk = async (dividers: Path[]) => {
  const res = await create(dividers);
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as Trace;
};

const put = (id: string, body: object) =>
  app.inject({ method: "PUT", url: `/api/traces/${id}`, payload: { name: "Farm", paths: [RING], ...body } });

const putOk = async (id: string, body: object) => {
  const res = await put(id, body);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as Trace;
};

const sectionWest = (t: Trace) => t.sections.find((s) => s.anchor[0] < S[0]) as Section;

describe("sections", () => {
  it("splits a square by one divider into two sections whose areas sum to the square", async () => {
    const t = await createOk([[S, N]]);
    expect(t.sections).toHaveLength(2);
    expect(t.sections.map((s) => s.name).sort()).toEqual(["Section 1", "Section 2"]);
    relClose(t.sections[0]?.areaAcres ?? 0, t.sections[1]?.areaAcres ?? 0, 1e-6);
    relClose((t.sections[0]?.areaAcres ?? 0) + (t.sections[1]?.areaAcres ?? 0), t.areaAcres);
  });

  it("counts the divider once in the fence length of the trace", async () => {
    const t = await createOk([[S, N]]);
    relClose(t.distanceM, pathDistanceM(RING) + pathDistanceM([S, N]));
  });

  it("gives each section the perimeter of its own face, shared divider included", async () => {
    const t = await createOk([[S, N]]);
    const west = sectionWest(t);
    relClose(west.perimeterM, pathDistanceM([SW, S, N, NW, W, SW]));
  });

  it("lists the sections with each trace", async () => {
    const t = await createOk([[S, N]]);
    const list = (await app.inject({ method: "GET", url: "/api/traces" })).json();
    expect(list[0].sections).toHaveLength(2);
    expect(list[0].sections[0]).toEqual({
      id: t.sections[0]?.id,
      name: t.sections[0]?.name,
      color: null,
      areaAcres: t.sections[0]?.areaAcres,
      perimeterM: t.sections[0]?.perimeterM,
    });
  });

  it("keeps the dividers, names, and anchors across a read", async () => {
    const t = await createOk([[S, N]]);
    const read = (await app.inject({ method: "GET", url: `/api/traces/${t.id}` })).json() as Trace;
    expect(read.dividers).toEqual([[S, N]]);
    expect(read.sections).toEqual(t.sections);
  });

  it("keeps renamed sections after the divider moves", async () => {
    const t = await createOk([[S, N]]);
    const west = sectionWest(t);
    const east = t.sections.find((s) => s.id !== west.id) as Section;
    await putOk(t.id, {
      dividers: [[S, N]],
      sections: [
        { id: west.id, name: "West hay", anchor: west.anchor },
        { id: east.id, name: "East pasture", anchor: east.anchor },
      ],
    });

    const moved = await putOk(t.id, { dividers: [[S, [-104.99955, 40.0003], N]] });

    const names = Object.fromEntries(moved.sections.map((s) => [s.id, s.name]));
    expect(names).toEqual({ [west.id]: "West hay", [east.id]: "East pasture" });
    expect(sectionWest(moved).areaAcres).toBeGreaterThan(west.areaAcres);
  });

  it("merges two sections when a divider goes away and keeps the older name", async () => {
    const t = await createOk([
      [S, CENTER, N],
      [W, CENTER],
    ]);
    expect(t.sections).toHaveLength(3);
    const renamed = t.sections.map((s, i) => ({ id: s.id, name: `Field ${i}`, anchor: s.anchor }));
    await putOk(t.id, { dividers: t.dividers, sections: renamed });
    const westIds = t.sections.filter((s) => s.anchor[0] < S[0]).map((s) => s.id);
    // Sections come back in creation order, so the first west section is the older one.
    const older = renamed.find((s) => westIds.includes(s.id)) as { id: string; name: string };

    const merged = await putOk(t.id, { dividers: [[S, CENTER, N]] });

    expect(merged.sections).toHaveLength(2);
    expect(sectionWest(merged)).toMatchObject({ id: older.id, name: older.name });
  });

  it("removes all sections when the last divider goes away", async () => {
    const t = await createOk([[S, N]]);
    const plain = await putOk(t.id, { dividers: [] });
    expect(plain.sections).toEqual([]);
    expect(plain.dividers).toEqual([]);
    relClose(plain.distanceM, pathDistanceM(RING));
  });

  it("creates a section with the given name for a new face", async () => {
    const t = await createOk([]);
    const named = await putOk(t.id, {
      dividers: [[S, N]],
      sections: [{ name: "Hay", anchor: [-104.9998, 40.0003] }],
    });
    expect(sectionWest(named).name).toBe("Hay");
    expect(named.sections.map((s) => s.name).sort()).toEqual(["Hay", "Section 1"]);
  });

  it("drops a listed section whose anchor shares a face with an older one", async () => {
    const t = await createOk([[S, N]]);
    const west = sectionWest(t);
    const east = t.sections.find((s) => s.id !== west.id) as Section;
    const res = await putOk(t.id, {
      dividers: [[S, N]],
      sections: [
        { id: west.id, name: west.name, anchor: west.anchor },
        { id: east.id, name: east.name, anchor: east.anchor },
        { name: "Extra", anchor: [-104.9999, 40.0001] },
      ],
    });
    expect(res.sections.map((s) => s.id).sort()).toEqual([west.id, east.id].sort());
  });

  it("gives a trace with no dividers no sections", async () => {
    const t = await createOk([]);
    expect(t.sections).toEqual([]);
    expect(t.dividers).toEqual([]);
  });

  it("deletes the sections with their trace", async () => {
    const t = await createOk([[S, N]]);
    await app.inject({ method: "DELETE", url: `/api/traces/${t.id}` });
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM trace_sections");
    expect(rows[0].n).toBe(0);
  });

  describe("rejects bad dividers with 422", () => {
    const island: Path[] = [
      [
        [-104.9998, 40.0002],
        [-104.9994, 40.0002],
      ],
      [
        [-104.9994, 40.0002],
        [-104.9996, 40.0004],
      ],
      [
        [-104.9996, 40.0004],
        [-104.9998, 40.0002],
      ],
    ];
    const cases: [string, Path[], string][] = [
      [
        "an end that touches nothing",
        [[S, CENTER]],
        "A divider end must touch the boundary or another divider.",
      ],
      [
        "an end on an edge but not on a vertex",
        [[[-104.9997, 40], N]],
        "A divider end must touch the boundary",
      ],
      ["a bend outside the ring", [[S, [-104.9996, 39.9999], N]], "A divider point is outside the boundary"],
      [
        "two dividers that cross without a shared vertex",
        [
          [S, N],
          [W, E],
        ],
        "Dividers cross.",
      ],
      ["an island of dividers", island, "Divider must connect to the boundary."],
      ["a divider with one point", [[S]], "A divider needs at least 2 points."],
    ];
    for (const [what, dividers, message] of cases) {
      it(what, async () => {
        const res = await create(dividers);
        expect(res.statusCode).toBe(422);
        expect(res.json().message).toContain(message);
      });
    }

    it("on an open trace", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/traces",
        payload: { name: "Fence", paths: [[S, N]], dividers: [[S, N]] },
      });
      expect(res.statusCode).toBe(422);
    });

    it("on a PUT, and the stored trace stays the same", async () => {
      const t = await createOk([[S, N]]);
      expect((await put(t.id, { dividers: [[S, CENTER]] })).statusCode).toBe(422);
      const read = (await app.inject({ method: "GET", url: `/api/traces/${t.id}` })).json() as Trace;
      expect(read.dividers).toEqual([[S, N]]);
    });

    it("for a section id of another trace", async () => {
      const other = await createOk([[S, N]]);
      const t = await createOk([[S, N]]);
      const s = other.sections[0] as Section;
      const res = await put(t.id, {
        dividers: [[S, N]],
        sections: [{ id: s.id, name: "x", anchor: s.anchor }],
      });
      expect(res.statusCode).toBe(422);
    });
  });

  describe("summary", () => {
    const summarize = async (ids: string[]) =>
      (await app.inject({ method: "POST", url: "/api/traces/summary", payload: { ids } })).json();

    it("counts the shared fence of two sections once in the covered length", async () => {
      const t = await createOk([[S, N]]);
      const body = await summarize(t.sections.map((s) => s.id));
      expect(body.count).toBe(2);
      relClose(body.distanceM, (t.sections[0]?.perimeterM ?? 0) + (t.sections[1]?.perimeterM ?? 0));
      relClose(body.coveredDistanceM, t.distanceM, 1e-6);
    });

    it("counts a trace and its sections once in covered length and covered acres", async () => {
      const t = await createOk([[S, N]]);
      const body = await summarize([t.id, ...t.sections.map((s) => s.id)]);
      expect(body.count).toBe(3);
      relClose(body.coveredDistanceM, t.distanceM, 1e-6);
      relClose(body.coveredAcres, t.areaAcres, 1e-6);
      relClose(body.summedAcres, t.areaAcres * 2, 1e-9);
    });

    it("gives the area and the perimeter as covered fence for one selected section of a divided trace", async () => {
      const t = await createOk([[S, N]]);
      const west = sectionWest(t);
      const body = await summarize([west.id]);
      relClose(body.coveredAcres, west.areaAcres, 1e-6);
      relClose(body.coveredDistanceM, west.perimeterM, 1e-6);
    });
  });
});

describe("section colors", () => {
  const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
  const patchColor = (traceId: string, sectionId: string, color: unknown) =>
    app.inject({
      method: "PATCH",
      url: `/api/traces/${traceId}/sections/${sectionId}`,
      payload: { color },
    });
  const read = async (id: string) =>
    (await app.inject({ method: "GET", url: `/api/traces/${id}` })).json() as Trace;
  const createColored = async (dividers: Path[]) => {
    const trace = await createOk(dividers);
    const { id } = sectionWest(trace);
    const res = await patchColor(trace.id, id, "#123ABC");
    expect(res.statusCode, res.body).toBe(200);
    return { trace, id, patched: res.json() as Trace };
  };
  const colorOf = (trace: Trace, id: string) => trace.sections.find((s) => s.id === id)?.color;

  it("gives a new section no color of its own, in the list and on read", async () => {
    const created = await createOk([[S, N]]);
    const [listed] = (await app.inject({ method: "GET", url: "/api/traces" })).json() as Trace[];
    for (const trace of [created, listed as Trace]) {
      expect(trace.sections.map((s) => s.color)).toEqual([null, null]);
    }
  });

  it("stores the color in lowercase and returns the trace in the list form", async () => {
    const { trace, id, patched } = await createColored([[S, N]]);
    const [listed] = (await app.inject({ method: "GET", url: "/api/traces" })).json() as Trace[];
    expect(patched).toEqual(listed);
    expect(colorOf(patched, id)).toBe("#123abc");
    const saved = await read(trace.id);
    expect(saved.sections.map((s) => s.color).sort()).toEqual(["#123abc", null]);
  });

  it("sets updatedAt", async () => {
    const trace = await createOk([[S, N]]);
    await pool.query("UPDATE traces SET updated_at = '2024-05-01' WHERE id = $1", [trace.id]);
    const before = Date.now();
    const patched = (await patchColor(trace.id, sectionWest(trace).id, "#123abc")).json() as Trace;
    expect(Math.abs(Date.parse(patched.updatedAt) - before)).toBeLessThan(60_000);
  });

  it("removes the color with null", async () => {
    const { trace, id } = await createColored([[S, N]]);
    expect((await patchColor(trace.id, id, null)).statusCode).toBe(200);
    expect(colorOf(await read(trace.id), id)).toBeNull();
  });

  it("keeps the color when PUT renames the section and moves the divider", async () => {
    const { trace, id } = await createColored([[S, N]]);
    const sections = trace.sections.map((s) => ({ id: s.id, name: "Renamed", anchor: s.anchor }));
    const saved = await putOk(trace.id, { dividers: [[S, [-104.99955, 40.0003], N]], sections });
    expect(colorOf(saved, id)).toBe("#123abc");
    expect(saved.sections.filter((s) => s.color !== null)).toHaveLength(1);
  });

  it("keeps the color of the section that stays after a merge", async () => {
    const trace = await createOk([
      [S, CENTER, N],
      [W, CENTER],
    ]);
    const older = sectionWest(trace);
    await patchColor(trace.id, older.id, "#123abc");
    const merged = await putOk(trace.id, { dividers: [[S, CENTER, N]] });
    expect(merged.sections).toHaveLength(2);
    expect(colorOf(merged, older.id)).toBe("#123abc");
  });

  it.each(["red", "#12345", "", 5, undefined])("rejects the color %j with 400", async (color) => {
    const { trace, id } = await createColored([[S, N]]);
    expect((await patchColor(trace.id, id, color)).statusCode).toBe(400);
    expect(colorOf(await read(trace.id), id)).toBe("#123abc");
  });

  it("gives 404 for an unknown trace, and for a section of a different trace", async () => {
    const trace = await createOk([[S, N]]);
    const other = await createOk([[S, N]]);
    const unknown = await patchColor(UNKNOWN_ID, sectionWest(trace).id, "#123abc");
    expect([unknown.statusCode, unknown.json().message]).toEqual([404, "Trace not found"]);
    const foreign = await patchColor(trace.id, sectionWest(other).id, "#123abc");
    expect([foreign.statusCode, foreign.json().message]).toEqual([404, "Section not found"]);
    expect(await read(trace.id)).toEqual(trace);
    expect(await read(other.id)).toEqual(other);
  });
});
