import { test, expect, type APIRequestContext } from "@playwright/test";
import { io, type Socket } from "socket.io-client";
import { randomUUID } from "node:crypto";

test("two socket clients share a room, recover their state and reject an outsider", async ({
  playwright,
  baseURL,
}, info) => {
  test.skip(info.project.name !== "desktop");
  const contexts: APIRequestContext[] = [];
  const sockets: Socket[] = [];
  async function client() {
    const http = await playwright.request.newContext({ baseURL });
    contexts.push(http);
    return http;
  }
  async function connect(http: APIRequestContext, code: string) {
    const { cookies } = await http.storageState();
    const socket = io(baseURL!, {
      autoConnect: false,
      reconnection: false,
      forceNew: true,
      auth: { code },
      transports: ["websocket"],
      extraHeaders: {
        Cookie: cookies.map((c) => c.name + "=" + c.value).join("; "),
      },
    });
    sockets.push(socket);
    const view = new Promise((resolve, reject) => {
      socket.once("game:state", resolve);
      socket.once("connect_error", reject);
    });
    socket.connect();
    await view;
    return socket;
  }
  try {
    const host = await client(),
      guest = await client();
    const response = await host.post("/api/coop", {
      data: {
        action: "create",
        name: "Host",
        character: "mira",
        manualStart: true,
      },
    });
    expect(response.ok()).toBeTruthy();
    const { view } = await response.json();
    const { code } = view;
    const a = await connect(host, code);
    const join = await guest.post("/api/coop", {
      data: { action: "join", code, name: "Guest", character: "ren" },
    });
    expect(join.ok()).toBeTruthy();
    const b = await connect(guest, code);
    await expect(connect(await client(), code)).rejects.toThrow();
    const post = (http: APIRequestContext, body: object) =>
      http.post("/api/coop", { data: { code, ...body } });
    expect((await post(guest, { action: "start" })).status()).toBe(409);
    for (const http of [guest, host])
      expect(
        (await post(http, { action: "ready", ready: true })).ok(),
      ).toBeTruthy();
    expect((await post(host, { action: "start" })).ok()).toBeTruthy();
    const from = view.position;
    const target = view.game.items.find(
      (item: { id: string }) => item.id === "food",
    ).position;
    for (let step = 1; step <= 5; step++) {
      await new Promise((resolve) => setTimeout(resolve, 750));
      const position = {
        x: from.x + ((target.x - from.x) * step) / 5,
        y: target.y,
        z: from.z + ((target.z - from.z) * step) / 5,
      };
      const moves = await Promise.all(
        [a, b].map((s) =>
          s.timeout(4000).emitWithAck("player:move", { position }),
        ),
      );
      expect(moves.every((move) => !!move.view)).toBeTruthy();
    }
    const pushed=Promise.race([a,b].map(peer=>new Promise<void>(resolve=>peer.once("game:state",state=>{
      expect(state.game.items.find((item:{id:string})=>item.id==="food").status).toBe("carried");
      resolve();
    }))));
    const claims = await Promise.all(
      [a, b].map((s) =>
        s
          .timeout(4000)
          .emitWithAck("item:pickup", {
            target: "food",
            actionId: randomUUID(),
          }),
      ),
    );
    expect(claims.filter((c) => c.view?.game.carried === "food")).toHaveLength(
      1,
    );
    expect(claims.filter((c) => c.status === 409)).toHaveLength(1);
    await pushed;
    const world = await b
      .timeout(4000)
      .emitWithAck("game:action", { action: "sync" });
    expect(
      world.view.game.items.find((item: { id: string }) => item.id === "food")
        .status,
    ).toBe("carried");
    const changed = new Promise<void>((resolve) =>
      b.once("room:updated", resolve),
    );
    const ack = await a
      .timeout(4000)
      .emitWithAck("game:action", { action: "storm", actionId: randomUUID() });
    expect(ack.view.game.phase).toBe("storm");
    await changed;
    expect(
      (await b.timeout(4000).emitWithAck("game:action", { action: "sync" }))
        .view.game.phase,
    ).toBe("storm");
    b.disconnect();
    const restored = await connect(guest, code);
    expect(
      (
        await restored
          .timeout(4000)
          .emitWithAck("game:action", { action: "sync" })
      ).view.matchId,
    ).toBe(view.matchId);
  } finally {
    sockets.forEach((s) => s.disconnect());
    await Promise.all(contexts.map((c) => c.dispose()));
  }
});
