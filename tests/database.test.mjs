import "./database-fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { migrate } from "../scripts/migrate.mjs";
import { closeDatabase, transaction } from "../src/lib/postgres.ts";

test("a committed record survives reconnect and repeated migrations, failed writes roll back", async () => {
  const put = (client, value) => client.query("INSERT INTO server_stats(key,value) VALUES ($1,$2)", [value, 7]);
  await transaction(client => put(client, "committed"));
  await assert.rejects(transaction(async client => {
    await put(client, "aborted");
    throw new Error("abort this transaction");
  }), /abort this transaction/);
  await closeDatabase();
  await Promise.all([migrate(process.env.DATABASE_URL), migrate(process.env.DATABASE_URL)]);
  const { rows } = await transaction(client => client.query(
    "SELECT key FROM server_stats WHERE key IN ('committed', 'aborted') ORDER BY key",
  ));
  assert.deepEqual(rows, [{ key: "committed" }]);
});
