import { randomBytes, randomUUID } from "node:crypto";
import { advanceGame, beginStorm, createGame, getOutcome, interact, throwItem, PREPARATION_SECONDS, SPAWN, STORM_SECONDS, toVec3, WORLD_BOUNDS, type CharacterId, type GamePhase, type Power, type Vec3 } from "../game/model";
import type { AdminEvent, Participant, RoomView } from "./coop-types";

type Player = Participant & { token: string; id: string; joined: number };
type Room = { code: string; matchId: string; players: Player[]; started: boolean; game: ReturnType<typeof createGame>; tick: number; seen: number; created: number; recorded?: boolean };
/** A single-player game runs in the browser and reports its progress here so administrators can see it. */
type Solo = {
  id: string; token: string; name: string; character: CharacterId; created: number; seen: number; closed: boolean;
  phase: GamePhase; elapsed: number; stormElapsed: number; delivered: number; bridge: boolean; power: Power; carried: string | null;
  /** An administrator message waiting for the player's next progress report. */
  notice: string | null; recorded: boolean;
};
/** One point of the online chart on the dashboard. */
type Sample = { at: number; players: number; rooms: number; solos: number };
/** A finished game, kept for the dashboard's results history. */
export type GameResult = { at: number; mode: "solo" | "coop"; label: string; names: string[]; score: number; seconds: number };
type AdminState = {
  maintenance: string | null; log: AdminEvent[]; kicked: Set<string>;
  since: number; samples: Sample[]; results: GameResult[]; peak: { players: number; at: number }; totals: { solo: number; rooms: number };
};
const shared = globalThis as typeof globalThis & { districtRooms?: Map<string, Room>; districtAdmin?: AdminState; districtSolos?: Map<string, Solo> };
const rooms = shared.districtRooms ??= new Map<string, Room>();
const solos = shared.districtSolos ??= new Map<string, Solo>();
const SOLO_IDLE_MS = 45_000;
const admin = shared.districtAdmin ??= { maintenance: null, log: [], kicked: new Set() } as unknown as AdminState;
// State kept across dev reloads may predate these fields.
admin.kicked ??= new Set();
admin.since ??= Date.now();
admin.samples ??= [];
admin.results ??= [];
admin.peak ??= { players: 0, at: Date.now() };
admin.totals ??= { solo: 0, rooms: 0 };
const IDLE_MS = 20 * 60_000;
const SAMPLE_MS = 15_000;
const SAMPLE_LIMIT = 240; // one hour of history
const LOG_LIMIT = 300;
const RESULT_LIMIT = 100;
const MESSAGE_LIMIT = 140;

export class RoomError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
function record(kind: AdminEvent["kind"], text: string, code?: string) {
  admin.log = [...admin.log, { at: Date.now(), kind, text, code }].slice(-LOG_LIMIT);
}
function online() {
  let players = 0;
  for (const room of rooms.values()) players += room.players.length;
  let active = 0;
  for (const solo of solos.values()) if (!solo.closed) active++;
  return { players: players + active, rooms: rooms.size, solos: active };
}
/** Samples who is online at most every 15 seconds; runs whenever players or administrators reach the server. */
function sample(force = false) {
  const now = Date.now();
  const current = online();
  if (current.players > admin.peak.players) admin.peak = { players: current.players, at: now };
  const last = admin.samples.at(-1);
  if (!force && last && now - last.at < SAMPLE_MS) return;
  admin.samples = [...admin.samples, { at: now, ...current }].slice(-SAMPLE_LIMIT);
}
function saveResult(result: Omit<GameResult, "at">) {
  admin.results = [...admin.results, { at: Date.now(), ...result }].slice(-RESULT_LIMIT);
}
/** Records a room's result once, the first time the server sees it finished. */
function settle(room: Room) {
  if (room.recorded || !room.started || room.game.phase !== "finished") return;
  room.recorded = true;
  saveResult({
    mode: "coop", label: room.code, names: room.players.map(p => p.name), score: getOutcome(room.game).score,
    seconds: Math.round((Date.now() - room.created) / 1000),
  });
}
function prune() {
  for (const room of rooms.values()) {
    if (Date.now() - room.seen > IDLE_MS) {
      rooms.delete(room.code);
      record("expired", `Комната ${room.code} удалена после 20 минут без активности.`, room.code);
    }
  }
  sample();
}
function advance(room: Room) {
  const now = Date.now();
  if (room.started) room.game = advanceGame(room.game, Math.max(0, now - room.tick) / 1000);
  room.tick = now;
  settle(room);
}
function snapshot(room: Room, player: Player): RoomView {
  const partner = room.players.find((p) => p !== player);
  return {
    code: room.code, matchId: room.matchId, started: room.started,
    game: { ...room.game, character: player.character, carried: player.carried },
    partner: partner && { name: partner.name, character: partner.character, position: partner.position, carried: partner.carried },
  };
}
function vector(value: unknown): value is Vec3 {
  if (!value || typeof value !== "object") return false;
  const v = value as Vec3;
  return [v.x, v.y, v.z].every(n => Number.isFinite(n) && Math.abs(n) <= WORLD_BOUNDS + 3);
}
const isHero = (value: unknown): value is CharacterId => value === "mira" || value === "sasha" || value === "ren" || value === "tim";
const ITEM_LABELS: Record<string, string> = Object.fromEntries(createGame().items.map(item => [item.id, item.label]));

/** Browser tabs report every few seconds; a silent tab (closed, offline) disappears from the dashboard. */
function pruneSolos() {
  for (const solo of solos.values()) {
    if (Date.now() - solo.seen > SOLO_IDLE_MS) {
      solos.delete(solo.id);
      if (!solo.closed) record("leave", `${solo.name} больше не на связи: одиночная игра скрыта.`);
    }
  }
  sample();
}
const soloScore = (solo: Solo) => Number(solo.delivered === 3) + Number(solo.bridge) + Number(solo.power === "shelter");

/** Single-player presence: `start` registers a game, `update` reports progress, `end` removes it. */
export function soloCommand(body: Record<string, unknown>, token: string) {
  pruneSolos();
  if (body.action === "start") {
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 24) : "";
    if (!name || !isHero(body.character)) throw new RoomError("Проверьте имя и героя.", 400);
    if (solos.size >= 1000) throw new RoomError("Сервер перегружен.", 503);
    const now = Date.now();
    const solo: Solo = {
      id: randomUUID(), token: randomUUID(), name, character: body.character, created: now, seen: now, closed: false,
      phase: "preparing", elapsed: 0, stormElapsed: 0, delivered: 0, bridge: false, power: null, carried: null,
      notice: null, recorded: false,
    };
    solos.set(solo.id, solo);
    admin.totals.solo++;
    sample(true);
    record("create", `${name} начинает одиночную игру.`);
    return { id: solo.id, token: solo.token };
  }
  const solo = typeof body.id === "string" ? solos.get(body.id) : undefined;
  if (!solo || solo.token !== token) throw new RoomError("Игра не найдена.", 404);
  if (solo.closed) {
    solos.delete(solo.id);
    throw new RoomError("Администратор завершил вашу игру.", 410);
  }
  if (body.action === "end") {
    solos.delete(solo.id);
    record("leave", `${solo.name} завершает одиночную игру.`);
    return { ok: true };
  }
  if (body.action !== "update") throw new RoomError("Неизвестное действие.", 400);
  const number = (value: unknown, max: number) => typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0;
  if (body.phase === "preparing" || body.phase === "storm" || body.phase === "finished") solo.phase = body.phase;
  solo.elapsed = number(body.elapsed, PREPARATION_SECONDS);
  solo.stormElapsed = number(body.stormElapsed, STORM_SECONDS);
  solo.delivered = Math.round(number(body.delivered, 3));
  solo.bridge = body.bridge === true;
  solo.power = body.power === "shelter" || body.power === "shop" ? body.power : null;
  solo.carried = typeof body.carried === "string" && body.carried in ITEM_LABELS ? body.carried : null;
  solo.seen = Date.now();
  return acknowledge(solo);
}
/** Records a finished single-player game once and hands over a pending administrator message. */
function acknowledge(solo: Solo) {
  if (solo.phase === "finished" && !solo.recorded) {
    solo.recorded = true;
    saveResult({ mode: "solo", label: "Одиночная", names: [solo.name], score: soloScore(solo), seconds: Math.round((solo.seen - solo.created) / 1000) });
  }
  const notice = solo.notice;
  solo.notice = null;
  return notice ? { ok: true, notice } : { ok: true };
}

export function roomCommand(body: Record<string, unknown>, token: string) {
  prune();
  const { action } = body;
  const code = typeof body.code === "string" ? body.code.toUpperCase() : "";
  let room = rooms.get(code);
  if (action === "create" || action === "join") {
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 24) : "";
    const character = body.character;
    if (!name || !(character === "mira" || character === "sasha" || character === "ren" || character === "tim")) throw new RoomError("Проверьте имя и героя.", 400);
    if (action === "create") {
      if (admin.maintenance !== null) throw new RoomError(admin.maintenance || "Сервер на обслуживании. Новые комнаты временно не создаются.", 503);
      if (rooms.size >= 500) throw new RoomError("Все комнаты заняты.", 503);
      let id: string;
      do { id = randomBytes(3).toString("hex").toUpperCase(); } while (rooms.has(id));
      const now = Date.now();
      room = { code: id, matchId: randomUUID(), players: [], started: false, game: createGame(character), tick: now, seen: now, created: now };
      rooms.set(id, room);
      admin.totals.rooms++;
    }
    if (!room) throw new RoomError("Комната не найдена.", 404);
    if (room.started || room.players.length >= 2) throw new RoomError("В комнате уже два игрока.", 409);
    const player: Player = { name, character, token: randomUUID(), id: randomUUID(), joined: Date.now(), position: toVec3(SPAWN), carried: null };
    room.players.push(player);
    room.started = room.players.length === 2;
    room.tick = room.seen = Date.now();
    record(action, action === "create" ? `${name} создаёт комнату ${room.code}.` : `${name} входит в комнату ${room.code}.`, room.code);
    sample(true);
    return { token: player.token, view: snapshot(room, player) };
  }
  if (admin.kicked.delete(token)) throw new RoomError("Администратор исключил вас из комнаты.", 403);
  if (!room) throw new RoomError("Комната закрыта.", 404);
  const player = room.players.find(p => p.token === token);
  if (!player) throw new RoomError("Нет доступа к комнате.", 403);
  advance(room);
  room.seen = Date.now();
  if (action === "leave") {
    room.players = room.players.filter(p => p !== player);
    record("leave", `${player.name} покидает комнату ${code}.`, code);
    if (room.game.phase !== "finished" || !room.players.length) rooms.delete(code);
    return { ok: true };
  }
  if (body.position !== undefined) {
    if (!vector(body.position)) throw new RoomError("Некорректная позиция.", 400);
    player.position = body.position;
  }
  if (action !== "sync") {
    if (!room.started) throw new RoomError("Ожидаем второго игрока.", 409);
    const current = { ...room.game, character: player.character, carried: player.carried };
    if (action === "interact") room.game = interact(current, player.position);
    else if (action === "throw" && vector(body.facing)) room.game = throwItem(current, player.position, body.facing);
    else if (action === "storm") room.game = beginStorm(current);
    else throw new RoomError("Неизвестное действие.", 400);
    player.carried = room.game.carried;
    settle(room);
  }
  return { view: snapshot(room, player) };
}

function find(code: string, matchId: string) {
  const room = rooms.get(code);
  if (!room || room.matchId !== matchId) throw new RoomError("Комната уже закрыта.", 404);
  return room;
}

export function listRooms() {
  prune();
  const now = Date.now();
  return Array.from(rooms.values(), room => {
    advance(room);
    const { game } = room;
    return {
      code: room.code, matchId: room.matchId,
      phase: room.started ? game.phase : "waiting" as const,
      created: room.created, idleSeconds: Math.round((now - room.seen) / 1000),
      players: room.players.map(p => ({
        id: p.id, name: p.name, character: p.character, joined: p.joined,
        carried: p.carried && (game.items.find(item => item.id === p.carried)?.label ?? p.carried),
      })),
      progress: {
        elapsed: Math.round(game.elapsed), stormElapsed: Math.round(game.stormElapsed),
        delivered: game.delivered.length, bridge: game.bridge, power: game.power,
        score: game.phase === "finished" ? getOutcome(game).score : null,
        lastMessage: game.lastMessage,
      },
    };
  }).sort((a, b) => b.created - a.created);
}

export function listSolos() {
  pruneSolos();
  const now = Date.now();
  return Array.from(solos.values()).filter(solo => !solo.closed).map(solo => ({
    id: solo.id, name: solo.name, character: solo.character, phase: solo.phase,
    created: solo.created, idleSeconds: Math.round((now - solo.seen) / 1000),
    carried: solo.carried && ITEM_LABELS[solo.carried],
    progress: {
      elapsed: Math.round(solo.elapsed), stormElapsed: Math.round(solo.stormElapsed),
      delivered: solo.delivered, bridge: solo.bridge, power: solo.power,
      score: solo.phase === "finished" ? soloScore(solo) : null,
    },
  })).sort((a, b) => b.created - a.created);
}

export function adminOverview() {
  const list = listRooms();
  const singles = listSolos();
  sample();
  const scores = admin.results.map(r => r.score);
  const count = (phase: string) => list.filter(room => room.phase === phase).length + singles.filter(solo => solo.phase === phase).length;
  return {
    rooms: list,
    solos: singles,
    stats: {
      rooms: list.length,
      solo: singles.length,
      players: list.reduce((sum, room) => sum + room.players.length, 0) + singles.length,
      waiting: count("waiting"), preparing: count("preparing"), storm: count("storm"), finished: count("finished"),
      peak: admin.peak.players, peakAt: admin.peak.at,
      totalSolo: admin.totals.solo, totalRooms: admin.totals.rooms,
      averageScore: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
      since: admin.since,
    },
    samples: admin.samples,
    results: [...admin.results].reverse(),
    maintenance: admin.maintenance,
    log: [...admin.log].reverse(),
  };
}

/** Shows an administrator message in the game's status line: rooms get it at once, single-player games on their next report. */
export function sendMessage(text: string, target: { code: string; matchId: string } | { id: string } | "all") {
  const message = text.trim().slice(0, MESSAGE_LIMIT);
  if (!message) throw new RoomError("Напишите сообщение.", 400);
  const line = `Администратор: ${message}`;
  const toRoom = (room: Room) => {
    advance(room);
    room.game = { ...room.game, lastMessage: line, events: [...room.game.events, line].slice(-8) };
  };
  if (target === "all") {
    let sent = 0;
    for (const room of rooms.values()) if (room.players.length) { toRoom(room); sent += room.players.length; }
    for (const solo of solos.values()) if (!solo.closed) { solo.notice = line; sent++; }
    record("admin", `Сообщение всем игрокам (${sent}): «${message}»`);
    return { sent };
  }
  if ("id" in target) {
    const solo = solos.get(target.id);
    if (!solo || solo.closed) throw new RoomError("Игра уже завершена.", 404);
    solo.notice = line;
    record("admin", `Сообщение игроку ${solo.name}: «${message}»`);
    return { sent: 1 };
  }
  const room = find(target.code, target.matchId);
  toRoom(room);
  record("admin", `Сообщение в комнату ${room.code}: «${message}»`, room.code);
  return { sent: room.players.length };
}

/** Closes several rooms and single-player games at once; ones that already ended are skipped. */
export function closeMany(targets: { rooms: { code: string; matchId: string }[]; solos: string[] }) {
  let closed = 0;
  for (const { code, matchId } of targets.rooms) {
    const room = rooms.get(code);
    if (room?.matchId === matchId) { rooms.delete(code); closed++; }
  }
  for (const id of targets.solos) {
    const solo = solos.get(id);
    if (solo && !solo.closed) { solo.closed = true; closed++; }
  }
  record("admin", `Массовое завершение: закрыто игр — ${closed}.`);
  return { closed };
}

/** The player's next progress report receives 410 and their game shows that the administrator ended it. */
export function closeSolo(id: string) {
  const solo = solos.get(id);
  if (!solo || solo.closed) throw new RoomError("Игра уже завершена.", 404);
  solo.closed = true;
  record("admin", `Одиночная игра игрока ${solo.name} завершена администратором.`);
}

export function closeRoom(code: string, matchId: string) {
  find(code, matchId);
  rooms.delete(code);
  record("admin", `Комната ${code} закрыта администратором.`, code);
}

/** Removes one player. An unfinished match returns to waiting so a friend can take the free seat by code. */
export function kickPlayer(code: string, matchId: string, playerId: string) {
  const room = find(code, matchId);
  const player = room.players.find(p => p.id === playerId);
  if (!player) throw new RoomError("Игрок уже покинул комнату.", 404);
  advance(room);
  if (player.carried) room.game = { ...throwItem({ ...room.game, carried: player.carried }, player.position, { x: 0, y: 0, z: 1 }), carried: null };
  room.players = room.players.filter(p => p !== player);
  admin.kicked.add(player.token);
  if (admin.kicked.size > 200) admin.kicked.delete(admin.kicked.values().next().value!);
  record("admin", `Игрок ${player.name} исключён из комнаты ${code}.`, code);
  if (!room.players.length) { rooms.delete(code); return; }
  if (room.game.phase !== "finished") room.started = false;
}

export function forceStorm(code: string, matchId: string) {
  const room = find(code, matchId);
  advance(room);
  if (!room.started || room.game.phase !== "preparing") throw new RoomError("Грозу можно начать только во время подготовки.", 409);
  room.game = beginStorm(room.game);
  record("admin", `В комнате ${code} гроза начата досрочно.`, code);
}

/** Closes finished and empty rooms, and rooms idle for at least `idleMinutes`. */
export function cleanupRooms(idleMinutes = 5) {
  const limit = Date.now() - idleMinutes * 60_000;
  let closed = 0;
  for (const room of rooms.values()) {
    advance(room);
    if ((room.started && room.game.phase === "finished") || !room.players.length || room.seen <= limit) {
      rooms.delete(room.code);
      closed++;
    }
  }
  record("admin", `Очистка: закрыто комнат — ${closed}.`);
  return closed;
}

/** `null` turns maintenance off; a string (possibly empty) blocks new rooms and is shown to players. */
export function setMaintenance(message: string | null) {
  admin.maintenance = message === null ? null : message.trim().slice(0, 160);
  record("admin", message === null ? "Режим обслуживания выключен." : "Включён режим обслуживания: новые комнаты не создаются.");
}
