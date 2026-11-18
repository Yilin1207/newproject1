import test from "node:test";
import assert from "node:assert/strict";
import { roomCommand } from "../src/lib/coop-server.ts";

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
