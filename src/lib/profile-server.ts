import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { account } from "./accounts";
import { isCharacter, isObject, inRange, legacyProfile, type DemoState, type Result } from "./profile-types";

const guestCookie = "district_guest";
export class ProfileError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function guestPlayer(request: Request, client: PoolClient): Promise<{id: string; cookie?: string}> {
  const user = await account(client, request);
  if (user) return { id: user.id };
  const token = (request.headers.get("cookie") ?? "").split(";").map(part => part.trim())
    .find(part => part.startsWith(guestCookie + "="))?.slice(guestCookie.length + 1);
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    const { rows } = await client.query<{id: string}>("SELECT id FROM players WHERE guest_token_hash = $1", [hash(token)]);
    if (rows[0]) return { id: rows[0].id };
  }
  const fresh = randomBytes(32).toString("hex");
  const id = randomUUID();
  await client.query("INSERT INTO players (id, guest_token_hash) VALUES ($1,$2)", [id, hash(fresh)]);
  const secure = new URL(request.url).protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
  return { id, cookie: `${guestCookie}=${fresh}; Path=/; Max-Age=34560000; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}` };
}

export async function insertPlayerResult(client: PoolClient, playerId: string, result: Result, verified=false): Promise<void> {
  await client.query(`INSERT INTO player_results
    (player_id,result_key,mode,finished_at,title,score,power,character,duration_seconds,supplies_count,bridge,personal_complete)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (player_id,result_key) ${verified ? `DO UPDATE SET
      mode=excluded.mode,finished_at=excluded.finished_at,title=excluded.title,score=excluded.score,power=excluded.power,
      character=excluded.character,duration_seconds=excluded.duration_seconds,supplies_count=excluded.supplies_count,
      bridge=excluded.bridge,personal_complete=excluded.personal_complete` : "DO NOTHING"}`,
    [playerId, result.id, result.mode ?? "solo", result.date, result.title, result.score, result.power,
      result.character, result.durationSeconds, result.suppliesCount, result.bridge, result.personalComplete]);
}

type ResultRow = {
  result_key: string; mode: string; finished_at: string; title: string; score: number; power: Result["power"];
  character: NonNullable<Result["character"]> | null; duration_seconds: number | null; supplies_count: number | null;
  bridge: boolean | null; personal_complete: boolean | null;
};
export async function readProfile(client: PoolClient, id: string): Promise<DemoState> {
  // Room and history must come from the same snapshot if a match is finishing concurrently.
  const { rows: [player] } = await client.query(`SELECT p.display_name,p.character,p.notifications,p.reduced_motion,
    p.volume,p.sensitivity,p.quality,
    CASE WHEN l.player_id IS NOT NULL THEN jsonb_build_object('code',l.code,'matchId',l.match_id,'ready',l.ready,
      'phase',l.phase,'supplies',l.supplies,'bridge',l.bridge,'power',l.power) END AS room,
    ARRAY(SELECT to_jsonb(r) FROM (
      SELECT result_key,mode,finished_at,title,score,power,character,duration_seconds,supplies_count,bridge,personal_complete
      FROM player_results WHERE player_id=p.id AND NOT hidden ORDER BY finished_at DESC,result_key DESC LIMIT 30
    ) r) AS history
    FROM players p LEFT JOIN solo_lobbies l ON l.player_id=p.id WHERE p.id=$1`, [id]);
  return {
    name: player.display_name, character: player.character, notifications: player.notifications, reducedMotion: player.reduced_motion,
    gameSettings: { volume: player.volume, sensitivity: player.sensitivity, quality: player.quality }, room: player.room,
    history: player.history.map((r: ResultRow) => ({
      id: r.result_key, date: new Date(r.finished_at).toISOString(), title: r.title, score: r.score, power: r.power,
      ...(r.mode === "coop" ? { mode: "coop" as const } : {}),
      ...(r.character !== null ? { character: r.character } : {}),
      ...(r.duration_seconds !== null ? { durationSeconds: r.duration_seconds } : {}),
      ...(r.supplies_count !== null ? { suppliesCount: r.supplies_count } : {}),
      ...(r.bridge !== null ? { bridge: r.bridge } : {}),
      ...(r.personal_complete !== null ? { personalComplete: r.personal_complete } : {}),
    })),
  };
}

const invalid = () => new ProfileError(400, "Некорректные данные профиля.");
const stale = () => new ProfileError(409, "Комната изменилась. Обновите данные и повторите действие.");
export async function modifyProfile(client: PoolClient, id: string, body: Record<string, unknown>) {
  const { rows: [player] } = await client.query("SELECT legacy_profile_imported,legacy_settings_imported,profile_edited,settings_edited,lobby_edited FROM players WHERE id=$1 FOR NO KEY UPDATE", [id]);
  if (body.action === "initialize") {
    const old = legacyProfile(body.profile, body.settings);
    if (!player.legacy_profile_imported && isObject(body.profile)) {
      // A previously inaccessible browser snapshot can arrive after the player has already played.
      if (!player.profile_edited) {
        await client.query(`UPDATE players SET display_name=$2,character=$3,notifications=$4,reduced_motion=$5
          WHERE id=$1`, [id, old.name, old.character, old.notifications, old.reducedMotion]);
      }
      if (old.room && !player.lobby_edited) {
        const room = old.room;
        await client.query(`INSERT INTO solo_lobbies (player_id,code,ready,phase,supplies,bridge,power,match_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (player_id) DO NOTHING`, [id, room.code, room.ready, room.phase,
          room.supplies, room.bridge, room.power, room.phase === "preparing" ? randomUUID() : null]);
      }
      await client.query("UPDATE players SET legacy_profile_imported=true WHERE id=$1", [id]);
    }
    // Older tabs can record more games after import. Existing and cleared result keys stay untouched.
    for (const result of old.history) await insertPlayerResult(client, id, result);
    if (!player.legacy_settings_imported && isObject(body.settings)) {
      if (!player.settings_edited) {
        await client.query("UPDATE players SET volume=$2,sensitivity=$3,quality=$4 WHERE id=$1",
          [id, old.gameSettings.volume, old.gameSettings.sensitivity, old.gameSettings.quality]);
      }
      await client.query("UPDATE players SET legacy_settings_imported=true WHERE id=$1", [id]);
    }
    return;
  }
  if (body.action === "preferences") {
    const fields = body.values;
    if (!isObject(fields)) throw invalid();
    const { name, character, notifications, reducedMotion, volume, sensitivity, quality } = fields;
    if ((name !== undefined && (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 24)) ||
        (character !== undefined && !isCharacter(character)) ||
        (notifications !== undefined && typeof notifications !== "boolean") ||
        (reducedMotion !== undefined && typeof reducedMotion !== "boolean") ||
        (volume !== undefined && !inRange(volume, 0, 1)) || (sensitivity !== undefined && !inRange(sensitivity, 0.4, 2)) ||
        (quality !== undefined && quality !== "low" && quality !== "high")) throw invalid();
    await client.query(`UPDATE players SET display_name=COALESCE($2,display_name),character=COALESCE($3,character),
      notifications=COALESCE($4,notifications),reduced_motion=COALESCE($5,reduced_motion),volume=COALESCE($6,volume),
      sensitivity=COALESCE($7,sensitivity),quality=COALESCE($8,quality),
      profile_edited=profile_edited OR $9,settings_edited=settings_edited OR $10 WHERE id=$1`, [id, typeof name === "string" ? name.trim() : null,
      character, notifications, reducedMotion, volume, sensitivity, quality,
      [name, character, notifications, reducedMotion].some(v => v !== undefined), [volume, sensitivity, quality].some(v => v !== undefined)]);
    if (character !== undefined) await client.query("UPDATE solo_lobbies SET ready=false WHERE player_id=$1 AND phase='lobby'", [id]);
    return;
  }
  if (body.action === "clearHistory") {
    await client.query("UPDATE player_results SET hidden=true WHERE player_id=$1 AND NOT hidden", [id]);
    return;
  }
  if (body.action === "createRoom") {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
    await client.query("UPDATE players SET lobby_edited=true WHERE id=$1", [id]);
    await client.query("INSERT INTO solo_lobbies (player_id,code) VALUES ($1,$2) ON CONFLICT (player_id) DO NOTHING", [id, code]);
    return;
  }
  const { rows: [room] } = await client.query("SELECT code,phase,ready,match_id FROM solo_lobbies WHERE player_id=$1 FOR UPDATE", [id]);
  if (!room || room.code !== body.code || room.match_id !== body.matchId) throw stale();
  if (body.action === "leaveRoom") {
    await client.query("DELETE FROM solo_lobbies WHERE player_id=$1", [id]);
  } else if (body.action === "ready" && typeof body.ready === "boolean" && room.phase === "lobby") {
    await client.query("UPDATE solo_lobbies SET ready=$2 WHERE player_id=$1", [id, body.ready]);
  } else if (body.action === "start" && ((room.ready && room.phase === "lobby") || room.phase === "finished")) {
    await client.query(`UPDATE solo_lobbies SET phase='preparing',match_id=$2,ready=true,supplies=false,bridge=false,power=NULL
      WHERE player_id=$1`, [id, randomUUID()]);
  } else if (body.action === "reset") {
    await client.query("UPDATE solo_lobbies SET phase='lobby',match_id=NULL,ready=false,supplies=false,bridge=false,power=NULL WHERE player_id=$1", [id]);
  } else throw invalid();
}
