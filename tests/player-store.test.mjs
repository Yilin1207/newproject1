import assert from "node:assert/strict";
import test from "node:test";
import { initialProfile, legacyProfile } from "../src/lib/profile-types.ts";
import { refreshProfile, saveGameSettings, saveProfile } from "../src/lib/demo-store.ts";

const legacy = { id: "previous-game", date: "2026-11-01T12:00:00.000Z", title: "Прошлая игра", score: 1, power: "shop" };

test("legacy profiles keep real results, unknown stats, room and valid settings", () => {
  const room = { code: "ABC234", ready: true, phase: "preparing", supplies: false, bridge: false, power: null };
  const migrated = legacyProfile({
    name: " Игрок ", room, history: [null, { ...legacy, demo: true }, { ...legacy, character: "wrong", suppliesCount: 4 }],
  }, { volume: 0, sensitivity: 2, quality: "low" });
  assert.deepEqual(migrated, {
    ...initialProfile, name: "Игрок", room: { ...room, matchId: null }, history: [legacy],
    gameSettings: { volume: 0, sensitivity: 2, quality: "low" },
  });
});

test("an interrupted import keeps the source and retries, subsequent changes send only dirty fields", async t => {
  const values = new Map([["nash-rayon.frontend.v1", JSON.stringify({ name: "Игрок", history: [legacy] })]]);
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    if (options.method === "GET") return Response.json(initialProfile);
    const body = JSON.parse(options.body);
    requests.push(body);
    if (!available) throw new TypeError("network unavailable");
    return Response.json(initialProfile);
  });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => values.get(key) ?? null, removeItem: key => values.delete(key),
  } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "localStorage", previous); else delete globalThis.localStorage; });
  let available = false;
  const requests = [];
  assert.equal(await refreshProfile(), false);
  assert.equal(values.size, 1);
  available = true;
  assert.equal(await refreshProfile(), true);
  assert.equal(values.size, 0);
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(requests[1].profile.history, [legacy]);
  assert.equal(await saveProfile({ character: "ren" }), true);
  assert.equal(await saveGameSettings({ volume: 0 }), true);
  assert.deepEqual(requests.slice(2), [
    { action: "preferences", values: { character: "ren" } }, { action: "preferences", values: { volume: 0 } },
  ]);
});
