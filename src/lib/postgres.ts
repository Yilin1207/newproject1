import { Pool, type PoolClient } from "pg";

// Share connections across Next.js development reloads. Game state lives in PostgreSQL.
const connection = globalThis as typeof globalThis & { districtPool?: Pool };

function pool() {
  if (!process.env.DATABASE_URL) throw new Error("Задайте DATABASE_URL для подключения к PostgreSQL.");
  if (!connection.districtPool) {
    const created = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 8,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
      application_name: "nash-rayon",
    });
    created.on("error", (error) => console.error("[postgres] idle connection:", error.name));
    connection.districtPool = created;
  }
  return connection.districtPool;
}

export async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { discard = true; }
    throw error;
  } finally {
    client.release(discard);
  }
}

export async function closeDatabase() {
  const current = connection.districtPool;
  delete connection.districtPool;
  await current?.end();
}
