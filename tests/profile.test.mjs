import "./database-fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { GET, POST } from "../src/app/api/profile/route.ts";
import { transaction } from "../src/lib/postgres.ts";
import { guestPlayer, insertPlayerResult } from "../src/lib/profile-server.ts";

const url = "https://district.test/api/profile";
const get = (cookie = "") => GET(new Request(url, { headers: { cookie } }));
const post = (cookie, body) => POST(new Request(url, { method: "POST", headers: { cookie, "Content-Type": "application/json" },
  body: JSON.stringify(body) }));
async function ok(response) {
  assert.equal(response.status, 200);
  return response.json();
}
test("guest profile, lobby, settings and result history survive requests and clients remain isolated", async () => {
  const first = await get();
  assert.match(first.headers.get("set-cookie"), /HttpOnly; SameSite=Lax; Secure/);
  const cookie = first.headers.get("set-cookie").split(";")[0];
  const legacy = { id: "old-1", date: "2026-11-01T12:00:00.000Z", title: "Старая игра", score: 1, power: "shop" };
  const initial = { action: "initialize", profile: { name: "Соседка", history: [legacy] }, settings: { quality: "low" } };
  assert.deepEqual((await ok(await post(cookie, initial))).history, [legacy]);
  const { id } = await transaction(client => guestPlayer(new Request(url, { headers: { cookie } }), client));
  const result = { ...legacy, id: "new-1", character: "ren", bridge: false, suppliesCount: 1, durationSeconds: 79 };
  await Promise.all([1, 2].map(() => transaction(client => insertPlayerResult(client, id, result))));
  const writes = [
    { action: "preferences", values: { name: "Другое имя" } },
    { action: "preferences", values: { sensitivity: 1.6, volume: 0 } },
    { action: "initialize", profile: { name: "Сброс", history: [] } },
  ];
  await Promise.all(writes.map(async body => ok(await post(cookie, body))));
  const profile = await ok(await get(cookie));
  assert.equal(profile.name, "Другое имя");
  assert.deepEqual(profile.gameSettings, { quality: "low", sensitivity: 1.6, volume: 0 });
  assert.deepEqual(profile.history.find(r => r.id === result.id), result);
  assert.equal(profile.history.length, 2);
  const stranger = (await get()).headers.get("set-cookie").split(";")[0];
  assert.deepEqual((await ok(await get(stranger))).history, []);
  assert.equal((await post("district_guest=" + id, { action: "clearHistory" })).status, 401);
  assert.equal((await post(cookie, { action: "preferences", values: { volume: 4 } })).status, 400);
  const { room } = await ok(await post(cookie, { action: "createRoom" }));
  const action = (verb, extra = {}) => post(cookie, { action: verb, code: room.code, matchId: null, ...extra });
  assert.equal((await action("start")).status, 400);
  await ok(await action("ready", { ready: true }));
  const started = (await ok(await action("start"))).room;
  assert.ok(started.matchId);
  assert.equal(started.phase, "preparing");
  assert.equal((await action("reset")).status, 409);
  assert.deepEqual((await ok(await get(cookie))).room, started);
  await ok(await action("leaveRoom", { matchId: started.matchId }));
  await ok(await post(cookie, { action: "clearHistory" }));
  await ok(await post(cookie, { ...initial, profile: { history: [legacy, { ...legacy, id: "old-tab-completion" }] } }));
  assert.deepEqual((await ok(await get(cookie))).history.map(r => r.id), ["old-tab-completion"]);
  await ok(await post(cookie, { action: "clearHistory" }));
  await transaction(client => insertPlayerResult(client, id, result));
  assert.deepEqual((await ok(await get(cookie))).history, []);
});
