import "./database-fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { GET as getProfile, POST as postProfile } from "../src/app/api/profile/route.ts";
import { POST as postSolo } from "../src/app/api/solo/route.ts";
import { advanceGame, beginStorm, createGame, interact, LOCATIONS, STORM_SECONDS, throwItem, toVec3 } from "../src/game/model.ts";
import { closeDatabase, transaction } from "../src/lib/postgres.ts";
import { connectSolo } from "../src/lib/solo-sync.ts";

const origin = "https://district.test";
const profileUrl = origin + "/api/profile";

test("a real lobby restores a full solo checkpoint and commits one result after a lost finish acknowledgement", async t => {
  const guest = await getProfile(new Request(profileUrl));
  assert.equal(guest.status, 200);
  const cookie = guest.headers.get("set-cookie").split(";")[0];
  const profile = () => getProfile(new Request(profileUrl, { headers: { cookie } })).then(r => r.json());
  async function lobby(body) {
    const response = await postProfile(new Request(profileUrl, {
      method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  }
  await lobby({ action: "initialize" });
  const { room: { code } } = await lobby({ action: "createRoom" });
  await lobby({ action: "ready", code, matchId: null, ready: true });
  const { room: { matchId: id }, name, character } = await lobby({ action: "start", code, matchId: null });

  let snapshot;
  let dropFinishAck = false;
  t.mock.method(globalThis, "fetch", async (path, init) => {
    assert.equal(path, "/api/solo");
    const response = await postSolo(new Request(origin + path, { ...init, headers: { ...init.headers, cookie } }));
    if (dropFinishAck && response.ok && JSON.parse(init.body).game?.phase === "finished") {
      dropFinishAck = false;
      throw new TypeError("response lost after commit");
    }
    return response;
  });

  function open() {
    let initialStatus;
    const ready = new Promise(resolve => { initialStatus = resolve; });
    const statuses = [];
    const session = connectSolo({
      id, name, character, read: () => snapshot ?? null,
      restore: (game, position) => { snapshot = { game, position }; },
      onNotice: () => {}, onStatus: state => { statuses.push(state); initialStatus(state); },
    });
    t.after(() => session.stop());
    return { session, ready, statuses };
  }
  const first = open();
  assert.equal((await first.ready).ready, true);
  let game = createGame(character);
  const item = id => game.items.find(item => item.id === id).position;
  game = interact(interact(game, item("food")), toVec3(LOCATIONS.shelter.interact));
  game = throwItem(interact(game, item("planks")), item("planks"), { x: 1, y: 0, z: 0 });
  game = advanceGame(interact(game, item("battery")), 123.5);
  const position = { x: -14.2, y: 0.08, z: 4.2 };
  const checkpoint = { game, position };
  snapshot = checkpoint;
  await first.session.flush();
  assert.equal(first.statuses.at(-1).error, "");
  first.session.stop();

  await closeDatabase();
  snapshot = undefined;
  assert.equal((await profile()).room.matchId, id);
  const second = open();
  assert.equal((await second.ready).ready, true);
  assert.deepEqual(snapshot, checkpoint);

  // The UUID alone cannot be used to recover the token or view the checkpoint.
  const stranger = await getProfile(new Request(profileUrl));
  const outsider = await postSolo(new Request(origin + "/api/solo", {
    method: "POST", headers: { "Content-Type": "application/json", cookie: stranger.headers.get("set-cookie").split(";")[0] },
    body: JSON.stringify({ action: "start", id, name, character }),
  }));
  assert.equal(outsider.status, 404);

  snapshot = { game: advanceGame(beginStorm(snapshot.game), STORM_SECONDS), position };
  dropFinishAck = true;
  await second.session.flush();
  assert.equal(second.statuses.at(-1).finished, false);
  assert.ok(second.statuses.at(-1).error);
  await second.session.flush();
  assert.equal(second.statuses.at(-1).finished, true);
  second.session.stop();
  await closeDatabase();

  const final = await profile();
  assert.equal(final.room.phase, "finished");
  assert.equal(final.room.matchId, id);
  assert.equal(final.history.length, 1);
  assert.equal(final.history[0].id, id);
  assert.equal(final.history[0].suppliesCount, 1);
  assert.equal(final.history[0].durationSeconds, 142);
  const counts = await transaction(client => client.query(
    "SELECT (SELECT count(*)::int FROM game_results WHERE match_id=$1) AS game, (SELECT count(*)::int FROM player_results WHERE match_id=$1) AS player", [id],
  ));
  assert.deepEqual(counts.rows[0], { game: 1, player: 1 });

  snapshot = undefined;
  const last = open();
  assert.equal((await last.ready).finished, true);
  assert.equal(snapshot.game.phase, "finished");
  assert.deepEqual(snapshot.position, position);
  last.session.stop();
  assert.notEqual((await lobby({ action: "start", code, matchId: id })).room.matchId, id);
});

test("a delayed unload from one tab cannot overwrite another tab's accepted checkpoint", async () => {
  const guest = await getProfile(new Request(profileUrl));
  const cookie = guest.headers.get("set-cookie").split(";")[0];
  async function command(body, token = "") {
    return postSolo(new Request(origin + "/api/solo", {
      method: "POST", headers: { cookie, "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(body),
    }));
  }
  const start = { action: "start", name: "Соседка", character: "mira" };
  const first = await command(start);
  assert.equal(first.status, 200);
  const { id, token, game, position } = await first.json();
  const accepted = { revision: 1, game: advanceGame(game, 2), position };
  const lostRace = { revision: 1, game: advanceGame(game, 3), position };
  assert.equal((await command({ action: "update", id, ...accepted }, token)).status, 200);
  const latest = { revision: 2, game: advanceGame(lostRace.game, 1), position, previous: lostRace };
  assert.equal((await command({ action: "update", id, ...latest }, token)).status, 409);
  assert.equal((await command({ action: "end", id, revision: 0 }, token)).status, 409);
  const resumed = await command({ ...start, id });
  assert.equal(resumed.status, 200);
  assert.equal((await resumed.json()).game.elapsed, 2);
});
