import test from "node:test";
import assert from "node:assert/strict";
import { closeRoom, roomCommand } from "../src/lib/coop-server.ts";
import { PREPARATION_SECONDS, STORM_SECONDS } from "../src/game/model.ts";

test("two players share pickups, repairs, storm and membership", () => {
  const first = roomCommand({ action: "create", name: "Мира", character: "mira" }, "");
  const code = first.view.code;
  const join = () => roomCommand({ action: "join", name: "Саша", character: "sasha", code }, "");
  const second = join();
  const act = (player, action, position) => roomCommand({ code, action, position }, player.token).view;
  assert.equal(second.view.partner.name, "Мира");
  assert.throws(join, /два игрока/);
  assert.throws(() => act({ token: "invalid" }, "sync"), /доступа/);
  const food = { x: 9, y: 0, z: -3 };
  assert.equal(act(first, "interact", food).game.carried, "food");
  assert.equal(act(second, "interact", food).game.carried, null);
  assert.equal(act(second, "interact", { x: -19, y: 0, z: 6 }).game.carried, "planks");
  assert.equal(act(first, "interact", { x: -12, y: 0, z: -4 }).game.delivered.length, 1);
  act(second, "interact", { x: 16, y: 0, z: 10 });
  const view = act(first, "sync");
  assert.equal(view.game.bridge, true);
  assert.equal(view.partner.position.x, 16);
  assert.equal(view.partner.token, undefined);
  act(first, "storm");
  assert.equal(act(second, "sync").game.phase, "storm");
  act(second, "leave");
  assert.throws(() => act(first, "sync"), /закрыта/);
});

test("returning to a private room refreshes its clock and inactivity deadline", (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const invite = () => roomCommand({ action: "invite", character: "mira" }, "", "host", "guest");
  const first = invite();
  const room = { code: first.view.code, matchId: first.view.matchId };
  const accept = () => roomCommand({ action: "acceptInvite", character: "sasha", ...room }, "", "guest");
  const resume = () => roomCommand({ action: "resume", ...room }, "", "host");
  try {
    accept();
    now += 2_000;
    assert.equal(invite().view.game.elapsed, 2);
    now += PREPARATION_SECONDS * 1_000;
    const storm = resume().view.game;
    assert.equal(storm.phase, "storm");
    assert.equal(storm.stormElapsed, 2);
    now += STORM_SECONDS * 1_000;
    assert.equal(accept().view.game.phase, "finished");
    now += 19 * 60_000;
    accept();
    now += 19 * 60_000;
    assert.equal(resume().token, first.token);
  } finally {
    closeRoom(room.code, room.matchId);
  }
});
