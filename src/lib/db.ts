import type { PoolClient } from "pg";
import type { AdminEvent } from "./coop-types";

export type StoredResult = { at: number; mode: "solo" | "coop"; label: string; names: string[]; score: number; seconds: number };
type Sample = { at: number; players: number; rooms: number; solos: number };

export async function record(client: PoolClient, kind: AdminEvent["kind"], text: string, code?: string) {
  await client.query("INSERT INTO admin_log (at, kind, text, code) VALUES (clock_timestamp(), $1, $2, $3)", [kind, text, code]);
}

export async function countGame(client: PoolClient, mode: "solo" | "coop") {
  await client.query(`INSERT INTO server_stats (key, value) VALUES ($1, 1)
    ON CONFLICT (key) DO UPDATE SET value = server_stats.value + 1, at = now()`,
  [mode === "solo" ? "total_solo" : "total_rooms"]);
}

/** Samples are serialized separately from gameplay. Room movement never waits for a chart update. */
export async function sample(client: PoolClient, force = false) {
  if (force) {
    await client.query("SELECT pg_advisory_xact_lock(4337221, 4)");
  } else {
    const due = await client.query(`SELECT pg_try_advisory_xact_lock(4337221, 4) AS acquired WHERE NOT EXISTS (
      SELECT 1 FROM (SELECT at FROM game_online_samples ORDER BY id DESC LIMIT 1) latest
      WHERE at > clock_timestamp() - interval '15 seconds')`);
    if (!due.rows[0]?.acquired) return;
  }
  const { rows: [counts] } = await client.query(`SELECT count(DISTINCT g.id) FILTER (WHERE g.mode='solo')::int AS solos,
    count(DISTINCT g.id) FILTER (WHERE g.mode='coop')::int AS rooms, count(m.id)::int AS players
    FROM game_matches g JOIN game_members m ON g.id=m.match_id AND m.left_at IS NULL
    WHERE g.closed_at IS NULL AND g.last_seen >= now() -
      CASE WHEN g.mode='solo' THEN interval '45 seconds' ELSE interval '20 minutes' END`);
  await client.query("INSERT INTO game_online_samples (players,rooms,solos) VALUES ($1,$2,$3)", [counts.players, counts.rooms, counts.solos]);
  await client.query("DELETE FROM game_online_samples WHERE id <= (SELECT id FROM game_online_samples ORDER BY id DESC OFFSET 240 LIMIT 1)");
  await client.query(`INSERT INTO server_stats (key,value) VALUES ('peak_players',$1)
    ON CONFLICT (key) DO UPDATE SET value=excluded.value, at=clock_timestamp()
    WHERE server_stats.value < excluded.value`, [counts.players]);
}

export async function loadHistory(client: PoolClient) {
  const results = await client.query<StoredResult>(`SELECT (extract(epoch FROM at)*1000)::float8 AS at,
    mode, label, names, score, seconds FROM game_results ORDER BY at DESC, id DESC LIMIT 100`);
  const log = await client.query<AdminEvent>(`SELECT (extract(epoch FROM at)*1000)::float8 AS at,
    kind, text, code FROM admin_log ORDER BY at DESC, id DESC LIMIT 300`);
  const stats = await client.query<{key: string; value: string; at: Date}>("SELECT key,value,at FROM server_stats");
  const service = await client.query<{maintenance: string | null; since: Date}>("SELECT maintenance,since FROM game_service");
  const samples = await client.query<Sample>(`SELECT (extract(epoch FROM at)*1000)::float8 AS at, players, rooms, solos
    FROM game_online_samples ORDER BY id`);
  const avg = await client.query<{average: number | null}>("SELECT avg(score)::float8 AS average FROM game_results");
  const stat = (key: string) => stats.rows.find(row => row.key === key);
  const peak = stat("peak_players");
  return {
    results: results.rows, log: log.rows, samples: samples.rows, maintenance: service.rows[0].maintenance,
    stats: {
      averageScore: avg.rows[0].average, since: service.rows[0].since.getTime(), storage: "database" as const,
      peak: Number(peak?.value ?? 0), peakAt: peak?.at.getTime() ?? 0,
      totalSolo: Number(stat("total_solo")?.value ?? 0), totalRooms: Number(stat("total_rooms")?.value ?? 0),
    },
  };
}
