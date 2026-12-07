import { randomUUID } from "node:crypto";
import nextEnv from "@next/env";
import pg from "pg";
import { migrate } from "../../scripts/migrate.mjs";

export async function testDatabase() {
  process.env.NODE_ENV ??= "test";
  nextEnv.loadEnvConfig(process.cwd());
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("Set TEST_DATABASE_URL in the environment or .env.test.local to a dedicated PostgreSQL test database.");
  const owner = new pg.Client({ connectionString: url });
  const schema = "district_test_" + randomUUID().replaceAll("-", "");
  await owner.connect();
  try {
    await owner.query(`CREATE SCHEMA "${schema}"`);
  } catch (error) {
    await owner.end();
    throw error;
  }
  async function dispose() {
    try { await owner.query(`DROP SCHEMA "${schema}" CASCADE`); } finally { await owner.end(); }
  }
  const scoped = new URL(url);
  scoped.searchParams.set("options", "-csearch_path=" + schema);
  try {
    await migrate(scoped.toString());
    return { url: scoped.toString(), dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
