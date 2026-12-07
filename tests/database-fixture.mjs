import { after } from "node:test";
import { testDatabase } from "./helpers/test-database.mjs";
import { closeDatabase } from "../src/lib/postgres.ts";

// Give each test process its own empty schema, even when several files run concurrently.
const fixture = await testDatabase();
process.env.DATABASE_URL = fixture.url;
after(async () => {
  try { await closeDatabase(); } finally { await fixture.dispose(); }
});
