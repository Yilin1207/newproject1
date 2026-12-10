import "./database-fixture.mjs";
import test from "node:test";
import {POST as admin} from "../src/app/api/admin/route.ts";
import assert from "node:assert/strict";
import { POST, GET } from "../src/app/api/auth/[operation]/route.ts";
import { GET as community } from "../src/app/api/[...path]/route.ts";
import { transaction, closeDatabase } from "../src/lib/postgres.ts";
import { randomUUID } from "node:crypto";
import { roomCommand } from "./game-api.mjs";

function auth(operation, body, cookie = "", origin = "http://localhost") {
  const request = new Request("http://localhost/api/auth/" + operation, {
    method: body ? "POST" : "GET",
    headers: { cookie, origin },
    body: body && JSON.stringify(body),
  });
  return (body ? POST : GET)(request, {
    params: Promise.resolve({ operation }),
  });
}
const jar = (response) => response.headers.get("set-cookie").split(";")[0];
async function api(path, cookie, method = "GET", body) {
  return community(
    new Request("http://localhost/api/" + path, {
      method,
      headers: { cookie },
      body: body && JSON.stringify(body),
    }),
    { params: Promise.resolve({ path: path.split("/") }) },
  );
}
test("account sessions survive reconnect, rotate independently and authorize profile and friendship mutations", async () => {
  const credentials = {
    username: "Mira",
    email: "mira@example.test",
    password: randomUUID(),
  };
  const register = await auth("register", credentials);
  assert.equal(register.status, 200);
  assert.match(register.headers.get("set-cookie"), /HttpOnly/);
  assert.deepEqual(await register.json(), { ok: true });
  const first = jar(register);
  assert.equal((await auth("register", credentials)).status, 409);
  assert.equal(
    (await auth("login", { ...credentials, password: "incorrect" })).status,
    401,
  );
  const second = jar(await auth("login", credentials));
  const me = await (await auth("me", undefined, first)).json();
  await closeDatabase();
  assert.deepEqual(await (await auth("me", undefined, second)).json(), me);
  const rotated = jar(await auth("refresh", {}, second));
  assert.equal((await auth("me", undefined, second)).status, 401);
  assert.equal(
    (await auth("logout", {}, first, "https://invalid.test")).status,
    403,
  );
  assert.equal((await auth("logout", {}, first)).status, 200);
  assert.equal((await auth("me", undefined, first)).status, 401);
  assert.equal(
    (await api("users/me", rotated, "PATCH", { name: "New Mira" })).status,
    200,
  );
  const friend = jar(
    await auth("register", {
      ...credentials,
      username: "Ren",
      email: "ren@example.test",
    }),
  );
  assert.equal(
    (await api("friends/request", rotated, "POST", { username: "Ren" })).status,
    200,
  );
  const [invitation] = await (await api("friends", friend)).json();
  assert.ok(invitation.incoming);
  assert.equal(
    (await api("friends/accept", rotated, "POST", { id: invitation.id }))
      .status,
    404,
  );
  assert.equal(
    (await api("friends/accept", friend, "POST", { id: invitation.id })).status,
    200,
  );
  const host = await roomCommand(
    { action: "create", name: "Mira", character: "mira" },
    "",
    rotated,
  );
  const { code, matchId } = host.view;
  await roomCommand(
    { action: "join", code, name: "Ren", character: "ren" },
    "",
    friend,
  );
  const command = { action: "storm", code, actionId: randomUUID() };
  await roomCommand(command, rotated);
  await roomCommand(command, rotated);
  await transaction((c) =>
    c.query(
      "UPDATE game_matches SET last_tick=now()-interval '30 seconds' WHERE id=$1",
      [matchId],
    ),
  );
  await roomCommand({ action: "sync", code }, rotated);
  const stats = await (await api("users/me/stats", rotated)).json();
  assert.equal(stats.games, 1);
  assert.ok(
    stats.experience > 0 && stats.achievements.some((a) => a.id === "first"),
  );
  assert.equal(
    (await (await api("games/history", rotated)).json())[0].match_id,
    matchId,
  );
  assert.equal(
    (await (await api("leaderboard/friends", friend)).json()).length,
    2,
  );
  assert.equal(
    (await api("friends/" + invitation.id, friend, "DELETE")).status,
    200,
  );
  assert.deepEqual(await (await api("friends", rotated)).json(), []);
  const outsider = jar(
    await auth("register", {
      ...credentials,
      email: "third@example.test",
      username: "Third",
    }),
  );
  assert.equal((await api("games/" + matchId, outsider)).status, 404);
  assert.equal((await api("games/" + matchId, friend)).status, 200);
  const publicUser = await (await api("users/" + me.id, outsider)).json();
  assert.equal(publicUser.email, undefined);
  assert.equal(
    (await api("users/" + me.id, outsider, "PATCH", { name: "Third" })).status,
    404,
  );
  for (const route of [
    "users/" + me.id + "/stats",
    "users/" + me.id + "/games",
    "leaderboard",
    "leaderboard/weekly",
  ])
    assert.equal((await api(route, outsider)).status, 200);
  await transaction((c) =>
    c.query("UPDATE sessions SET expires_at=now() WHERE player_id=$1", [me.id]),
  );
  assert.equal((await auth("me", undefined, rotated)).status, 401);
});

test("invalid logins consume the database-backed attempt budget", async () => {
  const body = { email: "rate@example.test", password: "invalid" };
  for (let i = 0; i < 12; i++)
    assert.equal((await auth("login", body)).status, 401);
  assert.equal((await auth("login", body)).status, 429);
});

test("a provisioned administrator can revoke a blocked account across devices",async()=>{
  const login={email:"moderator@example.test",username:"Moderator",password:randomUUID()};
  const operator=jar(await auth("register",login));
  const subject={...login,email:"resident@example.test",username:"Resident"};
  const first=jar(await auth("register",subject));
  const second=jar(await auth("login",subject));
  const actor=await (await auth("me",undefined,operator)).json();
  const resident=await (await auth("me",undefined,first)).json();
  const moderate=(cookie,body)=>admin(new Request("http://localhost/api/admin",{method:"POST",headers:{cookie},body:JSON.stringify(body)}));
  const body={action:"block",playerId:resident.id,blocked:true};
  assert.equal((await moderate(operator,body)).status,403);
  await transaction(c=>c.query("UPDATE accounts SET is_admin=true WHERE player_id=$1",[actor.id]));
  assert.equal((await moderate(operator,body)).status,200);
  for(const cookie of [first,second]) assert.equal((await auth("me",undefined,cookie)).status,401);
  assert.equal((await auth("login",subject)).status,401);
  assert.equal((await moderate(operator,{...body,blocked:false})).status,200);
  assert.equal((await auth("login",subject)).status,200);
});
