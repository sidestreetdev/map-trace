import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { buildApp } from "./app.ts";
import { migrate } from "./migrate.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const port = Number(process.env.PORT ?? 3000);
const migrationsDir =
  process.env.MIGRATIONS_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");

const pool = new pg.Pool({ connectionString: databaseUrl });
await migrate(pool, migrationsDir);

const app = buildApp(pool, { logger: true });
await app.listen({ host: "0.0.0.0", port });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  });
}
