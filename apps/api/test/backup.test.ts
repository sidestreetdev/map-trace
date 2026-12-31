import { copyFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildBackup, toBackupText } from "@map-trace/core/backup";
import { readTraceImport, type TraceImport } from "@map-trace/core/backup-import";
import type { Trace, TraceGroup } from "@map-trace/core/types";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { migrate } from "../src/migrate.ts";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Run `make test-api`.");

const MIGRATIONS = path.resolve(import.meta.dirname, "../migrations");
const FIRST_MIGRATION = "001_traces.sql";
// The other test files use the default database, and this file needs one before the later migrations.
const DATABASE = "backup_old_data";

const LONG_NAME = "🌾".repeat(100);
const RING = [
  [-105, 40],
  [-104.9996, 40],
  [-104.9992, 40],
  [-104.9992, 40.0006],
  [-104.9996, 40.0006],
  [-105, 40.0006],
  [-105, 40],
];
const DIVIDER = [
  [-104.9996, 40],
  [-104.9996, 40.0006],
];
// Clicks on the map give points with this many digits.
const EXACT_LINE = [
  [-93.10000000000001, 44.900000000000006],
  [-93.09123456789013, 44.91234567890123],
];

let admin: pg.Pool;
let pool: pg.Pool;
let app: FastifyInstance;

async function insertOldTrace(name: string, paths: number[][][], area: number | null) {
  await pool.query(
    `INSERT INTO traces (name, geom, is_closed, distance_m, area_acres, created_at, updated_at)
     VALUES ($1, ST_SetSRID(ST_GeomFromGeoJSON($2), 4326), $3, 100, $4, '2024-05-01 12:00:00.123456Z', '2024-05-01 12:00:00.123456Z')`,
    [name, JSON.stringify({ type: "MultiLineString", coordinates: paths }), area !== null, area],
  );
}

/** What the export button does, but with the answers of the API in this process. */
async function exportAndRead(): Promise<{ traces: Trace[]; data: TraceImport }> {
  const get = async <T>(address: string) => (await app.inject({ method: "GET", url: address })).json() as T;
  const [summaries, groups] = [
    await get<{ id: string }[]>("/api/traces"),
    await get<TraceGroup[]>("/api/groups"),
  ];
  const traces = await Promise.all(summaries.map(({ id }) => get<Trace>(`/api/traces/${id}`)));
  const text = toBackupText(buildBackup({ traces, groups }, new Date()));
  return { traces, data: readTraceImport(text, { now: Date.now() }) };
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: url });
  await admin.query(`DROP DATABASE IF EXISTS ${DATABASE}`);
  await admin.query(`CREATE DATABASE ${DATABASE}`);
  const address = new URL(url);
  address.pathname = `/${DATABASE}`;
  pool = new pg.Pool({ connectionString: address.href });

  const firstOnly = await mkdtemp(path.join(tmpdir(), "migrations-"));
  await copyFile(path.join(MIGRATIONS, FIRST_MIGRATION), path.join(firstOnly, FIRST_MIGRATION));
  await migrate(pool, firstOnly);
  await insertOldTrace("Old field", [RING], 1);
  await insertOldTrace("Old fence", [EXACT_LINE, DIVIDER], null);
  await insertOldTrace(LONG_NAME, [EXACT_LINE], null);
  await migrate(pool, MIGRATIONS);
  app = buildApp(pool);
});

afterAll(async () => {
  await app.close();
  await pool.end();
  await admin.query(`DROP DATABASE ${DATABASE}`);
  await admin.end();
});

describe("a backup of the HTTP version", () => {
  it("passes the import checks with traces from before colors, groups, and sections", async () => {
    const { traces, data } = await exportAndRead();
    expect(data.traces.map((t) => t.content.name).sort()).toEqual(
      ["Old fence", "Old field", LONG_NAME].sort(),
    );
    for (const { id, createdAt, updatedAt, content } of data.traces) {
      const saved = traces.find((t) => t.id === id);
      expect({ createdAt, updatedAt }).toEqual({ createdAt: saved?.createdAt, updatedAt: saved?.updatedAt });
      expect(content).toMatchObject({ color: saved?.color, paths: saved?.paths, dividers: [], sections: [] });
    }
  });

  it("passes the import checks with sections that PostGIS calculated", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/traces",
      payload: { name: "Divided", paths: [RING], dividers: [DIVIDER] },
    });
    expect(created.statusCode, created.body).toBe(201);
    const { traces, data } = await exportAndRead();
    const saved = traces.find((t) => t.name === "Divided") as Trace;
    const content = data.traces.find((t) => t.id === saved.id)?.content;
    expect(content?.sections.map((s) => [s.name, s.anchor])).toEqual(
      saved.sections.map((s) => [s.name, s.anchor]),
    );
    expect(content?.areaAcres).toBeCloseTo(saved.areaAcres as number, 6);
    expect(content?.distanceM).toBeCloseTo(saved.distanceM, 6);
  });
});
