import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { PoolClient } from "pg";
import { createGame, PREPARATION_SECONDS, STORM_SECONDS, type CharacterId, type GameState } from "../game/model";
import { countGame, record, sample } from "./db";
import { addMatch, addMember, admission, close, identity, isUuid, ITEM_LABELS, members, RoomError, settle, vector, type Match } from "./game-storage";

const supplies = ["food", "water", "blankets"];
const numeric = (n: unknown, max: number): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= max;
const phase = (p: unknown): p is GameState["phase"] => p === "preparing" || p === "storm" || p === "finished";
const power = (p: unknown): p is GameState["power"] => p === null || p === "shelter" || p === "shop";
const carried = (v: unknown): v is GameState["carried"] => v === null || (typeof v === "string" && Object.hasOwn(ITEM_LABELS, v));
function badSnapshot(): never { throw new RoomError("Некорректное состояние игры.", 400); }
function stale(): never { throw new RoomError("Сохранение уже изменилось. Загрузите текущую игру.", 409); }

/** Keep only the serializable fields consumed by the game; restore item definitions from the model. */
function readSnapshot(value: unknown, character: CharacterId): GameState {
  if (!value || typeof value !== "object") return badSnapshot();
  const g = value as Record<string, unknown>;
  if (!phase(g.phase) || !numeric(g.elapsed, PREPARATION_SECONDS) || !numeric(g.stormElapsed, STORM_SECONDS)
    || !carried(g.carried) || !power(g.power) || typeof g.bridge !== "boolean" || g.character !== character
    || !Array.isArray(g.delivered) || g.delivered.length > 3 || new Set(g.delivered).size !== g.delivered.length
    || !g.delivered.every(id => supplies.includes(id)) || !Array.isArray(g.items) || g.items.length !== 5
    || !Array.isArray(g.events) || g.events.length > 8 || !g.events.every(e => typeof e === "string" && e.length <= 512)
    || typeof g.lastMessage !== "string" || g.lastMessage.length > 512) return badSnapshot();
  const reported = g.items;
  const items = createGame(character).items.map(item => {
    const saved = reported.find(i => i && i.id === item.id);
    if (!saved || !["ground", "carried", "delivered", "installed"].includes(saved.status) || !vector(saved.position)) return badSnapshot();
    return { ...item, status: saved.status, position: { x: saved.position.x, y: saved.position.y, z: saved.position.z } };
  });
  return { character, phase: g.phase, elapsed: g.elapsed, stormElapsed: g.stormElapsed, carried: g.carried, items,
    delivered: g.delivered, power: g.power, bridge: g.bridge, events: g.events, lastMessage: g.lastMessage };
}

/** Older browser tabs send dashboard progress without the full world. */
function legacyProgress(world: GameState, body: Record<string, unknown>): GameState {
  const clamp = (value: unknown, previous: number, max: number) => typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : previous;
  return { ...world, phase: phase(body.phase) ? body.phase : world.phase,
    elapsed: clamp(body.elapsed, world.elapsed, PREPARATION_SECONDS), stormElapsed: clamp(body.stormElapsed, world.stormElapsed, STORM_SECONDS),
    delivered: supplies.slice(0, Math.round(clamp(body.delivered, world.delivered.length, 3))),
    bridge: typeof body.bridge === "boolean" ? body.bridge : world.bridge,
    power: power(body.power) ? body.power : world.power, carried: carried(body.carried) ? body.carried : world.carried };
}

async function lookup(client: PoolClient, id: string) {
  return (await client.query<Match>("SELECT * FROM game_matches WHERE id=$1 AND mode='solo' FOR UPDATE", [id])).rows[0];
}
const missing = () => new RoomError("Игра не найдена.", 404);
function checkOpen(match: Match) {
  if (match.closed_at) throw new RoomError(match.close_reason === "admin" ? "Администратор завершил вашу игру." : "Игра уже завершена.", 410);
}
export async function startSolo(client: PoolClient, body: Record<string, unknown>, playerId: string, authoritative=false) {
  const { name, character } = identity(body);
  const id = body.id === undefined ? randomUUID() : body.id;
  if (!isUuid(id)) throw new RoomError("Некорректный идентификатор игры.", 400);
  // A supplied lobby UUID makes two registration requests (including a lost response) converge.
  let match = await lookup(client, id);
  if (!match) {
    if(!authoritative && process.env.ALLOW_LEGACY_SOLO_CREATION!=="true") throw new RoomError("Обновите игру, чтобы начать новую историю.",409);
    if (body.id !== undefined) {
      const lobby = await client.query("SELECT 1 FROM solo_lobbies WHERE player_id=$1 AND match_id=$2 AND phase='preparing' FOR SHARE", [playerId, id]);
      if (!lobby.rowCount) throw missing();
    }
    await admission(client, "solo");
    match = await addMatch(client, id, null, character);
    if (match) {
      if(authoritative) {
        await client.query("UPDATE game_matches SET authoritative_solo=true WHERE id=$1",[id]);
        match.authoritative_solo=true;
      }
      await addMember(client, id, playerId, name, character);
      await countGame(client, "solo");
      await record(client, "create", `${name} начинает одиночную игру.`);
      await sample(client, true);
    } else {
      match = await lookup(client, id);
    }
  }
  if (!match) throw missing();
  const { rows: [player] } = await client.query("SELECT * FROM game_members WHERE match_id=$1 AND player_id=$2", [id, playerId]);
  if (!player || (match.authoritative_solo && !authoritative)) throw missing();
  checkOpen(match);
  await client.query("UPDATE game_matches SET last_seen=clock_timestamp() WHERE id=$1", [id]);
  return { id, token: id, game: match.world, position: player.position, revision: match.revision };
}

export async function soloCommand(client: PoolClient, body: Record<string, unknown>, _token: string, owner?: string) {
  if (body.action === "start" && owner) return startSolo(client, body, owner);
  if (!isUuid(body.id) || !isUuid(owner)) throw missing();
  const match = await lookup(client, body.id);
  if (!match || match.authoritative_solo) throw missing();
  const { rows: [credential] } = await client.query("SELECT id FROM game_members WHERE match_id=$1 AND player_id=$2", [match.id, owner]);
  if (!credential) throw missing();
  if (body.action === "end" && match.close_reason === "leave") return { ok: true };
  checkOpen(match);
  if (body.action !== "update" && body.action !== "end") throw new RoomError("Неизвестное действие.", 400);
  const players = await members(client, match.id);
  const player = players[0];
  let world = match.world;
  let revision = match.revision;
  let position = player.position;
  if (body.action === "end" && body.game === undefined && body.revision !== undefined && body.revision !== revision) return stale();
  if (body.game !== undefined) {
    if (body.position !== undefined && !vector(body.position)) return badSnapshot();
    if (!numeric(body.revision, 2147483647) || !Number.isInteger(body.revision)) return badSnapshot();
    const incoming = readSnapshot(body.game, player.character);
    position = body.position ?? position;
    if (body.revision < revision || ((body.revision === revision || match.finished_at)
      && (!isDeepStrictEqual(incoming, world) || !isDeepStrictEqual(position, player.position)))) {
      return stale();
    }
    if (body.revision > revision) {
      // A closing tab can send a final snapshot while its previous revision is still in flight.
      const previous = body.previous as Record<string, unknown> | undefined;
      if (previous !== undefined) {
        if (!previous || typeof previous !== "object" || previous.revision !== body.revision - 1 || !vector(previous.position)) return badSnapshot();
        const predecessor = readSnapshot(previous.game, player.character);
        if (previous.revision === revision && (!isDeepStrictEqual(predecessor, world) || !isDeepStrictEqual(previous.position, player.position))) return stale();
      }
      if (body.revision !== revision + 1 && !(previous && body.revision === revision + 2)) return stale();
    }
    world = incoming;
    revision = body.revision;
  } else if (!match.finished_at && body.action === "update") {
    world = legacyProgress(world, body);
    revision++;
  }
  match.world = world;
  await client.query("UPDATE game_matches SET world=$2, revision=$3, last_seen=clock_timestamp(), notice=NULL WHERE id=$1", [match.id, world, revision]);
  await client.query("UPDATE game_members SET position=$2, carried=$3 WHERE id=$1", [player.id, position, world.carried]);
  await settle(client, match, players);
  if (body.action === "end") {
    await close(client, match, "leave");
    await record(client, "leave", `${player.name} завершает одиночную игру.`);
  }
  await sample(client);
  return { ok: true, revision, ...(match.notice ? { notice: match.notice } : {}) };
}
