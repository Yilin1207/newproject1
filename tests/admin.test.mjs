import test from "node:test";
import assert from "node:assert/strict";
import { GET, DELETE } from "../src/app/api/admin/route.ts";
import { roomCommand } from "../src/lib/coop-server.ts";

test("admin key protects room listing and closure", async () => {
  const previous = process.env.DISTRICT_ADMIN_KEY;
  const req = (method, key, body) => new Request("http://localhost/api/admin", {
    method, headers: { authorization: "Bearer " + key }, body: body && JSON.stringify(body),
  });
  try {
    delete process.env.DISTRICT_ADMIN_KEY;
    assert.equal((await GET(req("GET", ""))).status, 503);
    process.env.DISTRICT_ADMIN_KEY = "test-only-admin";
    const { view, token } = roomCommand({ action: "create", name: "Player", character: "tim" }, "");
    assert.equal((await GET(req("GET", token))).status, 401);
    const data = await (await GET(req("GET", "test-only-admin"))).json();
    assert.equal(data.rooms[0].code, view.code);
    assert.ok(!JSON.stringify(data).includes(token));
    const target = { code: view.code, matchId: view.matchId };
    assert.equal((await DELETE(req("DELETE", token, target))).status, 401);
    assert.equal((await DELETE(req("DELETE", "test-only-admin", target))).status, 200);
    assert.throws(() => roomCommand({ action: "sync", code: view.code }, token), /закрыта/);
  } finally {
    if (previous === undefined) delete process.env.DISTRICT_ADMIN_KEY;
    else process.env.DISTRICT_ADMIN_KEY = previous;
  }
});
