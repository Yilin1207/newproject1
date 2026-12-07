import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import nextEnv from "@next/env";
import pg from "pg";

const directory = new URL("../db/migrations/", import.meta.url);

export async function migrate(connectionString) {
  if (!connectionString) throw new Error("Задайте DATABASE_URL для подключения к PostgreSQL.");
  const files = (await readdir(directory)).filter(name => /^\d+_.*\.sql$/.test(name)).sort();
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(394215, hashtext(current_schema()::text))");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const applied = [];
    for (const filename of files) {
      const sql = (await readFile(new URL(filename, directory), "utf8")).replaceAll("\r\n", "\n");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const { rows } = await client.query("SELECT checksum FROM schema_migrations WHERE filename=$1", [filename]);
      if (rows.length) {
        if (rows[0].checksum !== checksum) throw new Error("Изменилась применённая миграция " + filename);
        continue;
      }
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations(filename, checksum) VALUES ($1,$2)", [filename, checksum]);
      applied.push(filename);
    }
    await client.query("COMMIT");
    return applied;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  try {
    const applied = await migrate(process.env.DATABASE_URL);
    console.log(applied.length ? applied.join("\n") : "Все миграции уже применены.");
  } catch (error) {
    console.error("Не удалось применить миграции.", error.message);
    process.exitCode = 1;
  }
}
