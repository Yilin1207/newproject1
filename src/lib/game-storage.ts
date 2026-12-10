import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { createGame, getOutcome, SPAWN, toVec3, WORLD_BOUNDS, type CharacterId, type GameState, type Vec3 } from "../game/model";
import { insertPlayerResult } from "./profile-server";

export class RoomError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export type Match = {
  manual_start:boolean; authoritative_solo:boolean; solo_running:boolean;
  id: string; mode: "coop" | "solo"; code: string | null; world: GameState; started: boolean;
  created_at: Date; last_tick: Date; last_seen: Date; finished_at: Date | null;
  closed_at: Date | null; close_reason: string | null; notice: string | null; revision: number;
};
export type Member = {
  ready:boolean;
  id: string; player_id: string; name: string; character: CharacterId; position: Vec3; carried: string | null;
  joined_at: Date; left_at: Date | null; leave_reason: string | null; token: string;
  movement_at: Date; movement_credit: number;
};
export const isUuid = (value: unknown): value is string => typeof value === "string" && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value);
const isHero = (value: unknown): value is CharacterId => value === "mira" || value === "sasha" || value === "ren" || value === "tim";
export function identity(body: Record<string, unknown>) {
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 24) : "";
  const character = body.character;
  if (!name || !isHero(character)) throw new RoomError("Проверьте имя и героя.", 400);
  return { name, character };
}
export function vector(value: unknown): value is Vec3 {
  if (!value || typeof value !== "object") return false;
  const v = value as Vec3;
  return [v.x, v.y, v.z].every(n => Number.isFinite(n) && Math.abs(n) <= WORLD_BOUNDS + 3);
}
export const ITEM_LABELS: Record<string, string> = Object.fromEntries(createGame().items.map(item => [item.id, item.label]));

/** Serializes capacity checks and maintenance changes without locking an unrelated active match. */
export async function admission(client: PoolClient, mode: Match["mode"]) {
  const { rows: [service] } = await client.query("SELECT maintenance FROM game_service FOR UPDATE");
  if (mode === "coop" && service.maintenance !== null) throw new RoomError(service.maintenance || "Сервер на обслуживании. Новые комнаты временно не создаются.", 503);
  const counts = await client.query(`SELECT count(*)::int AS active FROM game_matches WHERE mode=$1 AND closed_at IS NULL
    AND last_seen >= now() - CASE WHEN mode='coop' THEN interval '20 minutes' ELSE interval '45 seconds' END`, [mode]);
  if (counts.rows[0].active >= (mode === "coop" ? 500 : 1000)) throw new RoomError("Все игры заняты.", 503);
}

export async function addMatch(client: PoolClient, id: string, code: string | null, character: CharacterId) {
  const { rows } = await client.query<Match>(`INSERT INTO game_matches (id,mode,code,world,started)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *`, [id, code ? "coop" : "solo", code, createGame(character), !code]);
  return rows[0];
}

export async function addMember(client: PoolClient, matchId: string, playerId: string, name: string, character: CharacterId) {
  const { rows } = await client.query<Member>(`INSERT INTO game_members (id,match_id,player_id,token,name,character,position)
    VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [randomUUID(), matchId, playerId, randomUUID(), name, character, toVec3(SPAWN)]);
  return rows[0];
}
export async function members(client: PoolClient, matchId: string) {
  const { rows } = await client.query<Member>(`SELECT * FROM game_members WHERE match_id=$1 AND left_at IS NULL ORDER BY joined_at,id`, [matchId]);
  return rows;
}

export async function close(client: PoolClient, match: Match, reason: string) {
  await client.query("UPDATE game_matches SET closed_at=clock_timestamp(), close_reason=$2 WHERE id=$1 AND closed_at IS NULL", [match.id, reason]);
  await client.query("UPDATE game_members SET left_at=clock_timestamp(), leave_reason=$2 WHERE match_id=$1 AND left_at IS NULL", [match.id, reason]);
}

/** Call while holding the match lock, in the same transaction as the final world update. */
export async function settle(client: PoolClient, match: Match, players: Member[]) {
  if (match.finished_at || match.world.phase !== "finished" || !match.started) return;
  const game = match.world;
  const seconds = Math.round(game.elapsed + game.stormElapsed);
  const { rows: [{ finished_at: finished }] } = await client.query<{ finished_at: Date }>(
    "UPDATE game_matches SET finished_at=date_trunc('milliseconds',clock_timestamp()) WHERE id=$1 RETURNING finished_at",
    [match.id],
  );
  await client.query(`INSERT INTO game_results (match_id,at,mode,label,names,score,seconds)
    VALUES ($1,$2,$3,$4,$5,$6,$7)`, [match.id, finished, match.mode, match.code ?? "Одиночная", players.map(p => p.name), getOutcome(game).score, seconds]);
  for (const player of [...players].sort((a,b)=>a.player_id.localeCompare(b.player_id))) {
    const outcome = getOutcome({ ...game, character: player.character });
    if (match.mode === "coop" || match.authoritative_solo) {
      // This ledger is written only by the authoritative match settlement.
      await client.query(`INSERT INTO ranked_results(match_id,player_id,score,personal_complete,duration_seconds,experience,finished_at,mode)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,[match.id,player.player_id,outcome.score,outcome.personalComplete,seconds,
        10 + outcome.score * 10 + (outcome.personalComplete ? 10 : 0),finished,match.mode]);
      await client.query("SELECT id FROM players WHERE id=$1 FOR NO KEY UPDATE",[player.player_id]);
      await client.query(`WITH unlocked AS (INSERT INTO earned_achievements (player_id,achievement_id)
        SELECT s.player_id,d.id FROM player_statistics s CROSS JOIN achievement_definitions d
        WHERE s.player_id=$1 AND (CASE d.metric WHEN 'games' THEN s.games WHEN 'wins' THEN s.wins WHEN 'objectives' THEN s.objectives WHEN 'cooperative' THEN s.cooperative ELSE (SELECT count(*) FROM game_events ev WHERE ev.player_id=s.player_id AND ev.event_type=d.metric) END)>=d.threshold
        ON CONFLICT DO NOTHING RETURNING achievement_id)
        UPDATE ranked_results SET experience=experience+(
          SELECT COALESCE(sum(d.experience_reward),0) FROM unlocked u JOIN achievement_definitions d ON d.id=u.achievement_id
        ) WHERE player_id=$1 AND match_id=$2`,[player.player_id,match.id]);
    }
    await insertPlayerResult(client, player.player_id, {
      id: match.id, date: finished.toISOString(), ...(match.mode === "coop" ? { mode: "coop" as const } : {}),
      title: outcome.title, score: outcome.score, power: outcome.power, bridge: outcome.bridge, suppliesCount: outcome.suppliesCount,
      personalComplete: outcome.personalComplete, character: player.character, durationSeconds: seconds,
    },true);
    await client.query("UPDATE player_results SET match_id=$1 WHERE player_id=$2 AND result_key=$3", [match.id, player.player_id, match.id]);
  }
  if (match.mode === "solo") {
    await client.query(`UPDATE solo_lobbies SET phase='finished', supplies=$1, bridge=$2, power=$3
      WHERE player_id=$4 AND match_id=$5 AND phase='preparing'`, [game.delivered.length === 3, game.bridge, game.power, players[0].player_id, match.id]);
  }
  match.finished_at = finished;
}
