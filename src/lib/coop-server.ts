import { randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { advanceGame, beginStorm, getOutcome, throwItem } from "../game/model";
import type { RoomView } from "./coop-types";
import { countGame, loadHistory, record, sample } from "./db";
import { addMatch, addMember, admission, close, identity, isUuid, ITEM_LABELS, members, RoomError, settle, type Match, type Member } from "./game-storage";
import { applyTurn,saveRoom } from "./game-turn";
import { transaction } from "./postgres";

export { RoomError };
export { soloCommand } from "./solo-server";
type RoomRef = { code: string; matchId: string };
const idleRoom = (room: Match) => Date.now() - room.last_seen.getTime() > 20 * 60_000;

async function find(client: PoolClient, code: string, matchId?: string) {
  const { rows: [room] } = await client.query<Match>("SELECT * FROM game_matches WHERE code=$1 AND closed_at IS NULL FOR UPDATE", [code]);
  if (!room || idleRoom(room) || (matchId !== undefined && matchId !== room.id)) return undefined;
  return room;
}
async function targetRoom(client: PoolClient, target: RoomRef) {
  const room = await find(client, target.code, target.matchId);
  if (!room) throw new RoomError("Комната уже закрыта.", 404);
  return room;
}

function snapshot(room: Match, player: Member, players: Member[]): RoomView {
  const partner = players.find(p => p.id !== player.id);
  return { revision:room.revision, code: room.code!, matchId: room.id, started: room.started, position: player.position,
    manualStart:room.manual_start, host:players[0]?.id===player.id, ready:player.ready, partnerReady:partner?.ready ?? false,
    game: { ...room.world, character: player.character, carried: player.carried },
    partner: partner && { name: partner.name, character: partner.character, position: partner.position, carried: partner.carried } };
}
async function advance(client: PoolClient, room: Match, players: Member[]) {
  const now = new Date(Math.max(Date.now(), room.last_tick.getTime()));
  if (room.started) room.world = advanceGame(room.world, (now.getTime() - room.last_tick.getTime()) / 1000);
  room.last_tick = now;
  await settle(client, room, players);
}


async function expire(client: PoolClient, room: Match, players: Member[]) {
  await advance(client, room, players);
  await saveRoom(client, room);
  await close(client, room, "expired");
  await record(client, "expired", `Комната ${room.code} удалена после 20 минут без активности.`, room.code!);
}

export async function roomCommand(client: PoolClient, body: Record<string, unknown>, owner: string) {
  const { action } = body;
  const code = typeof body.code === "string" ? body.code.toUpperCase() : "";
  if ((action === "create" || action === "join") && owner) {
    const { name, character } = identity(body);
    let room: Match | undefined;
    if (action === "create") {
      await admission(client, "coop");
      const expired = await client.query<Match>(`SELECT * FROM game_matches WHERE mode='coop' AND closed_at IS NULL
        AND last_seen < clock_timestamp() - interval '20 minutes' ORDER BY id FOR UPDATE SKIP LOCKED`);
      for (const stale of expired.rows) await expire(client, stale, await members(client, stale.id));
      do {
        room = await addMatch(client, randomUUID(), randomBytes(3).toString("hex").toUpperCase(), character);
      } while (!room);
      if(body.manualStart===true) {
        await client.query("UPDATE game_matches SET manual_start=true WHERE id=$1",[room.id]);
        room.manual_start=true;
      }
      await countGame(client, "coop");
    } else {
      room = await find(client, code);
    }
    if (!room) throw new RoomError("Комната не найдена.", 404);
    const players = await members(client, room.id);
    if (players.some(p => p.player_id === owner)) throw new RoomError("Вы уже участвуете в этой комнате.", 409);
    if (room.started || players.length >= 2) throw new RoomError("В комнате уже два игрока.", 409);
    const player = await addMember(client, room.id, owner, name, character);
    players.push(player);
    if(room.manual_start) {
      await client.query("UPDATE game_members SET ready=false WHERE id=$1",[player.id]);
      player.ready=false;
    }
    room.started = !room.manual_start && players.length === 2;
    room.last_tick = room.last_seen = new Date();
    await saveRoom(client, room);
    await record(client, action, action === "create" ? `${name} создаёт комнату ${room.code}.` : `${name} входит в комнату ${room.code}.`, room.code!);
    await sample(client, true);
    return { view: snapshot(room, player, players) };
  }
  const room = await find(client, code, typeof body.matchId === "string" ? body.matchId : undefined);
  if (!room) throw new RoomError("Комната закрыта.", 404);
  const players = await members(client, room.id);
  const player = players.find(p => p.player_id === owner);
  if (!player) {
    const kicked=(await client.query("SELECT 1 FROM game_members WHERE match_id=$1 AND player_id=$2 AND leave_reason='kick'",[room.id,owner])).rowCount;
    throw new RoomError(kicked ? "Администратор исключил вас из комнаты." : "Нет доступа к комнате.", 403);
  }
  await advance(client, room, players);
  room.last_seen = new Date();
  if(action==="ready" || action==="start") {
    if(!room.manual_start || room.started) throw new RoomError("Игра уже началась.",409);
    if(action==="ready" && typeof body.ready==="boolean") {
      player.ready=body.ready;
      await client.query("UPDATE game_members SET ready=$2 WHERE id=$1",[player.id,player.ready]);
    } else if(action==="start" && players[0].id===player.id && players.length===2 && players.every(p=>p.ready)) {
      room.started=true;
    } else throw new RoomError("Начать игру может хозяин после подтверждения обоих игроков.",409);
    await saveRoom(client,room);
    return {view:snapshot(room,player,players)};
  }
  if (action === "leave") {
    await client.query("UPDATE game_members SET left_at=clock_timestamp(),leave_reason='leave' WHERE id=$1", [player.id]);
    await saveRoom(client, room);
    if (room.world.phase !== "finished" || players.length === 1) await close(client, room, "leave");
    await record(client, "leave", `${player.name} покидает комнату ${code}.`, code);
    await sample(client);
    return { ok: true };
  }
  await applyTurn(client,room,players,player,body);
  await sample(client);
  return { view: snapshot(room, player, players) };
}



/** Lock multi-match admin operations in UUID order; gameplay locks a single match. */
async function openGames(client: PoolClient, mode?: Match["mode"]) {
  return (await client.query<Match>(`SELECT * FROM game_matches WHERE closed_at IS NULL
    AND (mode='coop' OR last_seen >= clock_timestamp() - interval '45 seconds')
    AND ($1::text IS NULL OR mode=$1) ORDER BY id FOR UPDATE`, [mode ?? null])).rows;
}
async function liveSolos(client: PoolClient) {
  const { rows } = await client.query<Match & Pick<Member, "name" | "character">>(`SELECT g.*, m.name, m.character
    FROM game_matches g JOIN game_members m ON g.id=m.match_id AND m.left_at IS NULL
    WHERE g.closed_at IS NULL AND g.mode='solo' AND g.last_seen >= clock_timestamp() - interval '45 seconds'
    ORDER BY g.created_at DESC`);
  return rows.map(solo => ({
    id: solo.id, name: solo.name, character: solo.character, phase: solo.world.phase,
    created: solo.created_at.getTime(), idleSeconds: Math.round((Date.now() - solo.last_seen.getTime()) / 1000),
    carried: solo.world.carried && ITEM_LABELS[solo.world.carried], progress: progress(solo.world),
  }));
}
function progress(game: Match["world"]) {
  return { elapsed: Math.round(game.elapsed), stormElapsed: Math.round(game.stormElapsed),
    delivered: game.delivered.length, bridge: game.bridge, power: game.power,
    score: game.phase === "finished" ? getOutcome(game).score : null };
}
function roomView(room: Match, players: Member[]) {
  return { code: room.code!, matchId: room.id, phase: room.started ? room.world.phase : "waiting" as const,
    created: room.created_at.getTime(), idleSeconds: Math.round((Date.now() - room.last_seen.getTime()) / 1000),
    players: players.map(p => ({ id: p.id, name: p.name, character: p.character, joined: p.joined_at.getTime(), carried: p.carried && ITEM_LABELS[p.carried] })),
    progress: { ...progress(room.world), lastMessage: room.world.lastMessage } };
}

export async function adminOverview() {
  return transaction(async client => {
    const rooms: ReturnType<typeof roomView>[] = [];
    for (const room of await openGames(client, "coop")) {
      const players = await members(client, room.id);
      if (idleRoom(room)) {
        await expire(client, room, players);
        continue;
      }
      if (room.started && !room.finished_at) {
        await advance(client, room, players);
        await saveRoom(client, room);
      }
      rooms.push(roomView(room, players));
    }
    rooms.sort((a, b) => b.created - a.created);
    const solos = await liveSolos(client);
    await sample(client);
    const history = await loadHistory(client);
    const count = (phase: string) => rooms.filter(r => r.phase === phase).length + solos.filter(s => s.phase === phase).length;
    return { ...history, rooms, solos, stats: { ...history.stats, rooms: rooms.length, solo: solos.length,
      players: rooms.reduce((n,r) => n + r.players.length, 0) + solos.length,
      waiting: count("waiting"), preparing: count("preparing"), storm: count("storm"), finished: count("finished") } };
  });
}

async function targetSolo(client: PoolClient, id: string) {
  const solo = isUuid(id) && (await client.query<Match>("SELECT * FROM game_matches WHERE id=$1 AND mode='solo' AND closed_at IS NULL FOR UPDATE", [id])).rows[0];
  if (!solo) throw new RoomError("Игра уже завершена.", 404);
  return solo;
}
async function messageRoom(client: PoolClient, room: Match, line: string) {
  const players = await members(client, room.id);
  await advance(client, room, players);
  room.world = { ...room.world, lastMessage: line, events: [...room.world.events, line].slice(-8) };
  await saveRoom(client, room);
  return players.length;
}
export async function sendMessage(text: string, target: RoomRef | { id: string } | "all") {
  const message = text.trim().slice(0, 140);
  if (!message) throw new RoomError("Напишите сообщение.", 400);
  const line = `Администратор: ${message}`;
  return transaction(async client => {
    let sent = 0;
    if (target === "all") {
      for (const game of await openGames(client)) {
        if (game.mode === "coop" && !idleRoom(game)) sent += await messageRoom(client, game, line);
        if (game.mode === "solo" && Date.now() - game.last_seen.getTime() <= 45_000) {
          await client.query("UPDATE game_matches SET notice=$2 WHERE id=$1", [game.id, line]);
          sent++;
        }
      }
      await record(client, "admin", `Сообщение всем игрокам (${sent}): «${message}»`);
    } else if ("id" in target) {
      const solo = await targetSolo(client, target.id);
      const [player] = await members(client, solo.id);
      await client.query("UPDATE game_matches SET notice=$2 WHERE id=$1", [solo.id, line]);
      await record(client, "admin", `Сообщение игроку ${player.name}: «${message}»`);
      sent = 1;
    } else {
      const room = await targetRoom(client, target);
      sent = await messageRoom(client, room, line);
      await record(client, "admin", `Сообщение в комнату ${room.code}: «${message}»`, room.code!);
    }
    return { sent };
  });
}

async function closeAdmin(client: PoolClient, match: Match) {
  if (match.mode === "coop") {
    await advance(client, match, await members(client, match.id));
    await saveRoom(client, match);
  }
  await close(client, match, "admin");
}
export function closeMany(targets: { rooms: RoomRef[]; solos: string[] }) {
  return transaction(async client => {
    let closed = 0;
    const ids = [...targets.rooms.map(r => r.matchId), ...targets.solos].filter(isUuid);
    const matches = await client.query<Match>("SELECT * FROM game_matches WHERE id=ANY($1::uuid[]) AND closed_at IS NULL ORDER BY id FOR UPDATE", [ids]);
    for (const match of matches.rows) {
      const selected = match.mode === "solo" ? targets.solos.includes(match.id) : targets.rooms.some(r => r.code === match.code && r.matchId === match.id);
      if (!selected) continue;
      await closeAdmin(client, match);
      closed++;
    }
    await record(client, "admin", `Массовое завершение: закрыто игр — ${closed}.`);
    return { closed };
  });
}
export function closeSolo(id: string) {
  return transaction(async client => {
    const game = await targetSolo(client, id);
    const [player] = await members(client, id);
    await closeAdmin(client, game);
    await record(client, "admin", `Одиночная игра игрока ${player.name} завершена администратором.`);
  });
}
export function closeRoom(code: string, matchId: string) {
  return transaction(async client => {
    await closeAdmin(client, await targetRoom(client, { code, matchId }));
    await record(client, "admin", `Комната ${code} закрыта администратором.`, code);
  });
}
export function kickPlayer(code: string, matchId: string, playerId: string) {
  return transaction(async client => {
    const room = await targetRoom(client, { code, matchId });
    const players = await members(client, room.id);
    const player = players.find(p => p.id === playerId);
    if (!player) throw new RoomError("Игрок уже покинул комнату.", 404);
    await advance(client, room, players);
    if (player.carried) room.world = { ...throwItem({ ...room.world, carried: player.carried }, player.position, { x: 0, y: 0, z: 1 }), carried: null };
    await client.query("UPDATE game_members SET left_at=clock_timestamp(), leave_reason='kick' WHERE id=$1", [player.id]);
    if (room.world.phase !== "finished") room.started = false;
    await saveRoom(client, room);
    if (players.length === 1) await close(client, room, "kick");
    await record(client, "admin", `Игрок ${player.name} исключён из комнаты ${code}.`, code);
  });
}
export function forceStorm(code: string, matchId: string) {
  return transaction(async client => {
    const room = await targetRoom(client, { code, matchId });
    await advance(client, room, await members(client, room.id));
    if (!room.started || room.world.phase !== "preparing") throw new RoomError("Грозу можно начать только во время подготовки.", 409);
    room.world = beginStorm(room.world);
    await client.query("SELECT set_config('game.storm_source','admin',true)");
    await saveRoom(client, room);
    await record(client, "admin", `В комнате ${code} гроза начата досрочно.`, code);
  });
}
export function cleanupRooms(idleMinutes = 5) {
  return transaction(async client => {
    let closed = 0;
    for (const room of await openGames(client, "coop")) {
      const players = await members(client, room.id);
      await advance(client, room, players);
      await saveRoom(client, room);
      if (room.world.phase === "finished" || !players.length || room.last_seen.getTime() <= Date.now() - idleMinutes * 60_000) {
        await close(client, room, "cleanup");
        closed++;
      }
    }
    await record(client, "admin", `Очистка: закрыто комнат — ${closed}.`);
    return closed;
  });
}
export function setMaintenance(message: string | null) {
  return transaction(async client => {
    await client.query("UPDATE game_service SET maintenance=$1", [message === null ? null : message.trim().slice(0, 160)]);
    await record(client, "admin", message === null ? "Режим обслуживания выключен." : "Включён режим обслуживания: новые комнаты не создаются.");
  });
}
