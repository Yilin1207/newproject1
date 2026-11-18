import { randomBytes, randomUUID } from "node:crypto";
import { advanceGame, beginStorm, createGame, interact, throwItem, SPAWN, toVec3, WORLD_BOUNDS, type Vec3 } from "../game/model";
import type { Participant, RoomView } from "./coop-types";

type Player = Participant & { token: string };
type Room = { code: string; matchId: string; players: Player[]; started: boolean; game: ReturnType<typeof createGame>; tick: number; seen: number };
const shared = globalThis as typeof globalThis & { districtRooms?: Map<string, Room> };
const rooms = shared.districtRooms ??= new Map<string, Room>();

export class RoomError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
function prune() {
  for (const room of rooms.values()) {
    if (Date.now() - room.seen > 20 * 60_000) rooms.delete(room.code);
  }
}
function advance(room: Room) {
  const now = Date.now();
  if (room.started) room.game = advanceGame(room.game, Math.max(0, now - room.tick) / 1000);
  room.tick = now;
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
      if (rooms.size >= 500) throw new RoomError("Все комнаты заняты.", 503);
      let id: string;
      do { id = randomBytes(3).toString("hex").toUpperCase(); } while (rooms.has(id));
      room = { code: id, matchId: randomUUID(), players: [], started: false, game: createGame(character), tick: Date.now(), seen: Date.now() };
      rooms.set(id, room);
    }
    if (!room) throw new RoomError("Комната не найдена.", 404);
    if (room.started || room.players.length >= 2) throw new RoomError("В комнате уже два игрока.", 409);
    const player: Player = { name, character, token: randomUUID(), position: toVec3(SPAWN), carried: null };
    room.players.push(player);
    room.started = room.players.length === 2;
    room.tick = room.seen = Date.now();
    return { token: player.token, view: snapshot(room, player) };
  }
  if (!room) throw new RoomError("Комната закрыта.", 404);
  const player = room.players.find(p => p.token === token);
  if (!player) throw new RoomError("Нет доступа к комнате.", 403);
  advance(room);
  room.seen = Date.now();
  if (action === "leave") {
    room.players = room.players.filter(p => p !== player);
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
  }
  return { view: snapshot(room, player) };
}

export function listRooms() {
  prune();
  return Array.from(rooms.values(), room => {
    advance(room);
    return {
      code: room.code, matchId: room.matchId,
      players: room.players.map(p => p.name),
      phase: room.started ? room.game.phase : "waiting",
    };
  });
}

export function closeRoom(code: string, matchId: string) {
  if (rooms.get(code)?.matchId !== matchId) throw new RoomError("Комната уже закрыта.", 404);
  rooms.delete(code);
}
