import assert from "node:assert/strict";
import test from "node:test";
import { connectSolo } from "../src/lib/solo-sync.ts";
import { advanceGame, beginStorm, createGame, interact, STORM_SECONDS } from "../src/game/model.ts";

const id = "e77f87b4-9b06-4d55-b341-63f31725c732";
const position = { x: 2, y: 0, z: 4 };
const game = interact(createGame("tim"), position);
const settled = () => new Promise(resolve => setImmediate(resolve));

function setup(t, handle, overrides = {}) {
  const calls = [];
  const statuses = [];
  const restored = [];
  t.mock.method(globalThis, "fetch", async (path, request) => {
    assert.equal(path, "/api/solo");
    assert.equal(request.credentials, "same-origin");
    const body = JSON.parse(request.body);
    calls.push(body);
    if (body.action !== "start") assert.equal(request.headers.Authorization, "Bearer test-token");
    return handle(body, request);
  });
  const sync = connectSolo({
    id, name: "Игрок", character: "tim",
    read: () => ({ game, position }),
    restore: (state, player) => restored.push({ game: state, position: player }),
    onNotice: () => {}, onStatus: value => statuses.push(value), ...overrides,
  });
  t.after(() => sync.stop());
  return { sync, calls, statuses, restored };
}

const startReply = (values = {}) => Response.json({
  id, token: "test-token", revision: 0, game: null, position: null, ...values,
});

test("resumes the same match and position before sending any progress", async t => {
  const { sync, calls, statuses, restored } = setup(t, body => body.action === "start"
    ? startReply({ revision: 21, game, position }) : Response.json({}));
  await settled();
  assert.deepEqual(calls, [{ action: "start", id, name: "Игрок", character: "tim" }]);
  assert.deepEqual(restored, [{ game, position }]);
  assert.equal(restored[0].game.carried, "water");
  assert.equal(statuses.at(-1).ready, true);
  await sync.flush();
  assert.deepEqual(calls[1], { action: "update", id, revision: 22, game, position });
  sync.stop();
  assert.equal(calls.filter(call => call.action === "end").length, 0);
});

test("retries a lost acknowledgement with the same payload before confirming the final revision", async t => {
  let current = game;
  let attempts = 0;
  const { sync, calls, statuses } = setup(t, body => {
    if (body.action === "start") return startReply();
    if (++attempts === 1) throw new TypeError("connection interrupted");
    return Response.json({});
  }, { read: () => ({ game: current, position }) });
  await settled();
  await sync.flush();
  assert.ok(statuses.at(-1).error);
  current = advanceGame(beginStorm(game), STORM_SECONDS);
  await sync.flush();
  assert.deepEqual(calls[1], calls[2]);
  assert.equal(statuses.at(-1).finished, false);
  await sync.flush();
  assert.deepEqual(calls[3], { action: "update", id, revision: 2, game: current, position });
  assert.equal(statuses.at(-1).finished, true);
  await sync.flush();
  assert.equal(calls.length, 4);
});

test("a stale writer stops publishing and cannot end the newer game", async t => {
  const { sync, calls, statuses } = setup(t, body => body.action === "start"
    ? startReply() : Response.json({ error: "Игра обновлена." }, { status: 409 }));
  await settled();
  await sync.flush();
  assert.equal(statuses.at(-1).blocked, true);
  assert.equal(await sync.end(), false);
  await sync.flush();
  sync.pageHide();
  assert.equal(calls.length, 2);
});

test("reload sends a newer keepalive checkpoint while an earlier request is in flight", async t => {
  let release;
  let current = game;
  const { sync, calls } = setup(t, (body, request) => {
    if (body.action === "start") return startReply();
    if (body.revision === 1) return new Promise(resolve => { release = resolve; });
    assert.equal(request.keepalive, true);
    return Response.json({});
  }, { read: () => ({ game: current, position }) });
  await settled();
  const first = sync.flush();
  current = beginStorm(current);
  sync.pageHide();
  sync.stop();
  release(Response.json({}));
  await first;
  assert.deepEqual(calls[2], {
    action: "update", id, revision: 2, game: current, position, previous: { revision: 1, game, position },
  });
});

test("a finished checkpoint reopens the stored ending without reporting another result", async t => {
  const final = advanceGame(beginStorm(game), STORM_SECONDS);
  const { sync, calls, statuses, restored } = setup(t, () => startReply({ revision: 12, game: final, position }));
  await settled();
  assert.deepEqual(restored, [{ game: final, position }]);
  assert.equal(statuses.at(-1).finished, true);
  assert.equal(await sync.end(), true);
  await sync.flush();
  assert.equal(calls.length, 1);
});
