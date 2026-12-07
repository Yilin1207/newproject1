import "./database-fixture.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { transaction } from "../src/lib/postgres.ts";
import { guestPlayer } from "../src/lib/profile-server.ts";
import { beginStorm } from "../src/game/model.ts";
import { roomCommand, soloCommand } from "./game-api.mjs";

test("two players share pickups, repairs, storm and membership", async () => {
  const first = await roomCommand({ action: "create", name: "Мира", character: "mira" }, "");
  const code = first.view.code;
  const join = () => roomCommand({ action: "join", name: "Саша", character: "sasha", code }, "");
  const second = await join();
  const act = async (player, action, position) => (await roomCommand({ code, action, position }, player.token)).view;
  assert.equal(second.view.partner.name, "Мира");
  await assert.rejects(join, /два игрока/);
  await assert.rejects(() => act({ token: "invalid" }, "sync"), /доступа/);
  const food = { x: 9, y: 0, z: -3 };
  assert.equal((await act(first, "interact", food)).game.carried, "food");
  assert.equal((await act(second, "interact", food)).game.carried, null);
  assert.equal((await act(second, "interact", { x: -19, y: 0, z: 6 })).game.carried, "planks");
  assert.equal((await act(first, "interact", { x: -12, y: 0, z: -4 })).game.delivered.length, 1);
  await act(second, "interact", { x: 16, y: 0, z: 10 });
  const view = await act(first, "sync");
  assert.equal(view.game.bridge, true);
  assert.equal(view.partner.position.x, 16);
  assert.equal(view.partner.token, undefined);
  await act(first, "storm");
  assert.equal((await act(second, "sync")).game.phase, "storm");
  await act(second, "leave");
  await assert.rejects(() => act(first, "sync"), /закрыта/);
});

test("two concurrent joins fill one seat and a separate server reads the committed world", async () => {
  const host = await roomCommand({ action: "create", name: "Хозяин", character: "mira" });
  const { code, matchId } = host.view;
  await assert.rejects(() => roomCommand({ action: "join", code, name: "Хозяин", character: "mira" }, "", host.cookie), error => error.status === 409);
  const joins = await Promise.allSettled(["Саша", "Рен"].map(name => roomCommand({ action: "join", code, name, character: "sasha" })));
  assert.deepEqual(joins.map(j => j.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(joins.find(j => j.status === "rejected").reason.status, 409);
  const guest = joins.find(j => j.status === "fulfilled").value;
  const position = { x: 9, y: 0, z: -3 };
  const pickups = await Promise.all([host, guest].map(p => roomCommand({ action: "interact", code, position }, p.token)));
  assert.equal(pickups.filter(p => p.view.game.carried === "food").length, 1);
  const script = `import {roomCommand} from './tests/game-api.mjs';
    import {closeDatabase} from './src/lib/postgres.ts';
    const [code,token] = process.argv.slice(1);
    console.log(JSON.stringify((await roomCommand({action:'sync',code},token)).view));
    await closeDatabase();`;
  const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script, code, guest.token]);
  const restored = JSON.parse(stdout);
  assert.equal(restored.matchId, matchId);
  assert.equal(restored.game.items.find(i => i.id === "food").status, "carried");
  assert.deepEqual(restored.position, position);
  await roomCommand({ action: "storm", code }, host.token);
  await transaction(client => client.query("UPDATE game_matches SET last_tick=now()-interval '20 seconds' WHERE id=$1", [matchId]));
  const finishes = await Promise.all([host, guest].map(p => roomCommand({ action: "sync", code }, p.token)));
  assert.ok(finishes.every(p => p.view.game.phase === "finished"));
  await roomCommand({ action: "leave", code }, host.token);
  await roomCommand({ action: "leave", code }, guest.token);
  await transaction(async client => {
    const { rows } = await client.query(`SELECT m.character,m.left_at,p.character AS result_character
      FROM game_members m JOIN player_results p ON p.player_id=m.player_id AND p.match_id=m.match_id WHERE m.match_id=$1`, [matchId]);
    assert.equal(rows.length, 2);
    assert.ok(rows.every(row => row.left_at && row.character === row.result_character));
    assert.equal((await client.query("SELECT 1 FROM game_results WHERE match_id=$1", [matchId])).rowCount, 1);
  });
});

test("solo checkpoint resumes only for its player and settles once across concurrent retries", async () => {
  const id = randomUUID();
  const start = { action: "start", name: "Игрок", character: "tim", id };
  const cookie = await transaction(async client => {
    const guest = await guestPlayer(new Request("http://localhost/"), client);
    await client.query("INSERT INTO solo_lobbies(player_id,code,match_id,phase) VALUES ($1,'ABCDEF',$2,'preparing')", [guest.id, id]);
    return guest.cookie.split(";")[0];
  });
  await assert.rejects(() => soloCommand(start), error => error.status === 404);
  const game = await soloCommand(start, "", cookie);
  const world = beginStorm(game.game);
  const position = { x: 5, y: 1, z: -6 };
  const update = { action: "update", id, game: world, position, revision: 1 };
  await soloCommand(update, game.token);
  await assert.rejects(() => soloCommand({ ...update, revision: 0 }, game.token), error => error.status === 409);
  await assert.rejects(() => soloCommand({ ...update, position: { ...position, x: 2 } }, game.token), error => error.status === 409);
  await assert.rejects(() => soloCommand({ ...update, revision: 3 }, game.token), error => error.status === 409);
  await assert.rejects(() => soloCommand({ ...update, revision: 2, previous: { ...update, position: { ...position, x: 9 } } }, game.token), error => error.status === 409);
  await assert.rejects(() => soloCommand(start), error => error.status === 404);
  const restored = await soloCommand(start, "", cookie);
  assert.equal(restored.token, game.token);
  assert.equal(restored.revision, 1);
  assert.deepEqual(restored.game, world);
  assert.deepEqual(restored.position, position);
  const finish = { ...update, revision: 3, previous: { ...update, revision: 2 }, game: { ...world, phase: "finished", stormElapsed: 18 } };
  await Promise.all([soloCommand(finish, game.token), soloCommand(finish, game.token)]);
  await soloCommand({ action: "end", id }, game.token);
  assert.ok((await soloCommand({ action: "end", id }, game.token)).ok);
  await transaction(async client => {
    const { rows } = await client.query(`SELECT g.closed_at,p.score,l.phase FROM game_matches g JOIN player_results p ON p.match_id=g.id
      JOIN solo_lobbies l ON p.player_id=l.player_id WHERE g.id=$1`, [id]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].phase, "finished");
    assert.ok(rows[0].closed_at);
  });
});
