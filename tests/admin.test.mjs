import "./database-fixture.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { GET, DELETE, POST } from "../src/app/api/admin/route.ts";
import { roomCommand, soloCommand } from "./game-api.mjs";

const ADMIN = "test-only-admin";
const req = (method, key, body) => new Request("http://localhost/api/admin", {
  method, headers: { authorization: "Bearer " + key }, body: body && JSON.stringify(body),
});
const overview = async () => (await GET(req("GET", ADMIN))).json();
const pair = async () => {
  const host = await roomCommand({ action: "create", name: "Мира", character: "mira" }, "");
  const guest = await roomCommand({ action: "join", name: "Саша", character: "sasha", code: host.view.code }, "");
  return { host, guest, code: host.view.code, matchId: host.view.matchId };
};
async function withKey(fn) {
  const previous = process.env.DISTRICT_ADMIN_KEY;
  process.env.DISTRICT_ADMIN_KEY = ADMIN;
  try { await fn(); } finally {
    await POST(req("POST", ADMIN, { action: "maintenance", enabled: false }));
    const data = await overview();
    if (data.rooms.length || data.solos.length) {
      await POST(req("POST", ADMIN, { action: "close-many",
        rooms: data.rooms.map(({ code, matchId }) => ({ code, matchId })), solos: data.solos.map(({ id }) => id) }));
    }
    if (previous === undefined) delete process.env.DISTRICT_ADMIN_KEY;
    else process.env.DISTRICT_ADMIN_KEY = previous;
  }
}

test("admin key protects room listing and closure", async () => {
  const previous = process.env.DISTRICT_ADMIN_KEY;
  delete process.env.DISTRICT_ADMIN_KEY;
  assert.equal((await GET(req("GET", ""))).status, 503);
  if (previous !== undefined) process.env.DISTRICT_ADMIN_KEY = previous;
  await withKey(async () => {
    const { view, token } = await roomCommand({ action: "create", name: "Player", character: "tim" }, "");
    assert.equal((await GET(req("GET", token))).status, 401);
    const data = await overview();
    assert.equal(data.rooms[0].code, view.code);
    assert.equal(data.stats.waiting, 1);
    assert.ok(!JSON.stringify(data).includes(token));
    const target = { code: view.code, matchId: view.matchId };
    assert.equal((await DELETE(req("DELETE", token, target))).status, 401);
    assert.equal((await POST(req("POST", token, { action: "cleanup" }))).status, 401);
    assert.equal((await DELETE(req("DELETE", ADMIN, target))).status, 200);
    await assert.rejects(() => roomCommand({ action: "sync", code: view.code }, token), /закрыта/);
    assert.match((await overview()).log[0].text, /закрыта администратором/);
  });
});

test("kicking a player frees the seat for someone else", async () => withKey(async () => {
  const { host, guest, code, matchId } = await pair();
  const room = (await overview()).rooms.find(r => r.code === code);
  assert.equal(room.players.length, 2);
  assert.equal(room.players[1].character, "sasha");
  const kick = await POST(req("POST", ADMIN, { action: "kick", code, matchId, playerId: room.players[1].id }));
  assert.equal(kick.status, 200);
  await assert.rejects(() => roomCommand({ action: "sync", code }, guest.token), /исключил/);
  assert.equal((await roomCommand({ action: "sync", code }, host.token)).view.started, false);
  const replacement = await roomCommand({ action: "join", name: "Рен", character: "ren", code }, "");
  assert.equal(replacement.view.partner.name, "Мира");
  assert.equal((await roomCommand({ action: "sync", code }, host.token)).view.started, true);
}));

test("storm can be started early only while preparing", async () => withKey(async () => {
  const { host, code, matchId } = await pair();
  assert.equal((await POST(req("POST", ADMIN, { action: "storm", code, matchId }))).status, 200);
  assert.equal((await roomCommand({ action: "sync", code }, host.token)).view.game.phase, "storm");
  assert.equal((await POST(req("POST", ADMIN, { action: "storm", code, matchId }))).status, 409);
  assert.equal((await POST(req("POST", ADMIN, { action: "storm", code: "NOPE00", matchId }))).status, 404);
}));

test("maintenance blocks new rooms, cleanup closes empty and finished ones", async () => withKey(async () => {
  const { code } = await pair();
  await POST(req("POST", ADMIN, { action: "maintenance", enabled: true, message: "Обновляем сервер" }));
  assert.equal((await overview()).maintenance, "Обновляем сервер");
  await assert.rejects(() => roomCommand({ action: "create", name: "Тим", character: "tim" }, ""), /Обновляем сервер/);
  await POST(req("POST", ADMIN, { action: "maintenance", enabled: false }));
  const lonely = await roomCommand({ action: "create", name: "Тим", character: "tim" }, "");
  await roomCommand({ action: "leave", code: lonely.view.code }, lonely.token);
  assert.equal((await POST(req("POST", ADMIN, { action: "cleanup", idleMinutes: 0 }))).status, 400);
  const response = await POST(req("POST", ADMIN, { action: "cleanup", idleMinutes: 5 }));
  assert.equal((await response.json()).result.closed, 0);
  assert.ok((await overview()).rooms.some(r => r.code === code));
  assert.equal((await POST(req("POST", ADMIN, { action: "unknown" }))).status, 400);
}));

test("single-player games report progress and can be ended by the administrator", async () => withKey(async () => {
  const { id, token } = await soloCommand({ action: "start", name: "Мира", character: "mira" }, "");
  await soloCommand({ action: "update", id, phase: "storm", elapsed: 9999, stormElapsed: 5, delivered: 2, bridge: true, power: "shelter", carried: "water" }, token);
  const data = await overview();
  const solo = data.solos.find(s => s.id === id);
  assert.equal(solo.phase, "storm");
  assert.equal(solo.progress.elapsed, 600);
  assert.equal(solo.progress.delivered, 2);
  assert.equal(solo.carried, "Питьевая вода");
  assert.ok(data.stats.solo >= 1);
  assert.ok(!JSON.stringify(data).includes(token));
  await assert.rejects(() => soloCommand({ action: "update", id }, "wrong-token"), /не найдена/);
  assert.equal((await POST(req("POST", ADMIN, { action: "end-solo", id }))).status, 200);
  assert.ok(!(await overview()).solos.some(s => s.id === id));
  await assert.rejects(() => soloCommand({ action: "update", id }, token), error => error.status === 410);
  const other = await soloCommand({ action: "start", name: "Тим", character: "tim" }, "");
  await soloCommand({ action: "end", id: other.id }, other.token);
  assert.ok(!(await overview()).solos.some(s => s.id === other.id));
}));

test("administrator messages reach rooms, single-player games and everyone at once", async () => withKey(async () => {
  const { host, code, matchId } = await pair();
  const solo = await soloCommand({ action: "start", name: "Рен", character: "ren" }, "");
  assert.equal((await POST(req("POST", ADMIN, { action: "message", text: "  ", code, matchId }))).status, 400);
  assert.equal((await POST(req("POST", ADMIN, { action: "message", text: "Привет" }))).status, 400);
  assert.equal((await POST(req("POST", ADMIN, { action: "message", text: "Держитесь вместе", code, matchId }))).status, 200);
  assert.equal((await roomCommand({ action: "sync", code }, host.token)).view.game.lastMessage, "Администратор: Держитесь вместе");
  assert.equal((await POST(req("POST", ADMIN, { action: "message", text: "Только тебе", id: solo.id }))).status, 200);
  assert.equal((await soloCommand({ action: "update", id: solo.id }, solo.token)).notice, "Администратор: Только тебе");
  assert.equal((await soloCommand({ action: "update", id: solo.id }, solo.token)).notice, undefined, "a message is delivered once");
  const all = await (await POST(req("POST", ADMIN, { action: "message", target: "all", text: "Перезапуск через 5 минут" }))).json();
  assert.ok(all.result.sent >= 3);
  assert.equal((await soloCommand({ action: "update", id: solo.id }, solo.token)).notice, "Администратор: Перезапуск через 5 минут");
  assert.match((await overview()).log[0].text, /Сообщение всем игрокам/);
  await soloCommand({ action: "end", id: solo.id }, solo.token);
}));

test("several games can be closed at once", async () => withKey(async () => {
  const first = await pair();
  const second = await pair();
  const solo = await soloCommand({ action: "start", name: "Тим", character: "tim" }, "");
  assert.equal((await POST(req("POST", ADMIN, { action: "close-many", rooms: [], solos: [] }))).status, 400);
  assert.equal((await POST(req("POST", ADMIN, { action: "close-many", rooms: [{ code: first.code }], solos: [] }))).status, 400);
  const response = await POST(req("POST", ADMIN, {
    action: "close-many",
    rooms: [{ code: first.code, matchId: first.matchId }, { code: second.code, matchId: "stale" }],
    solos: [solo.id],
  }));
  assert.equal((await response.json()).result.closed, 2);
  const data = await overview();
  assert.ok(!data.rooms.some(r => r.code === first.code));
  assert.ok(data.rooms.some(r => r.code === second.code), "a room with another match id stays open");
  await assert.rejects(() => soloCommand({ action: "update", id: solo.id }, solo.token), error => error.status === 410);
}));

test("dashboard keeps finished results, online history and totals", async () => withKey(async () => {
  const before = (await overview()).stats;
  const solo = await soloCommand({ action: "start", name: "Мира", character: "mira" }, "");
  await soloCommand({ action: "update", id: solo.id, phase: "finished", delivered: 3, bridge: true, power: "shop" }, solo.token);
  await soloCommand({ action: "update", id: solo.id, phase: "finished", delivered: 3, bridge: true, power: "shop" }, solo.token);
  const data = await overview();
  const mine = data.results.filter(r => r.names[0] === "Мира" && r.mode === "solo" && r.at >= Date.now() - 5000);
  assert.equal(mine.length, 1, "a finished game is recorded once");
  assert.equal(mine[0].score, 2);
  assert.equal(data.stats.totalSolo, before.totalSolo + 1);
  assert.ok(data.stats.peak >= 1);
  assert.ok(data.samples.length >= 1);
  assert.equal(typeof data.stats.averageScore, "number");
  await soloCommand({ action: "end", id: solo.id }, solo.token);
}));
