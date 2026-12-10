import next from "next";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { coopRequest } from "./src/lib/coop-request";
import type { RoomView } from "./src/lib/coop-types";
import { RoomError } from "./src/lib/game-storage";
import { transaction } from "./src/lib/postgres";

function option(flag: string, fallback: string) {
  const index = process.argv.indexOf(flag);
  return index < 0 ? fallback : process.argv[index + 1];
}
async function main() {
  const dev = process.argv.includes("--dev");
  if (!process.env.NODE_ENV)
    Object.assign(process.env, {
      NODE_ENV: dev ? "development" : "production",
    });
  const hostname = option("--hostname", "0.0.0.0");
  const port = Number(option("--port", process.env.PORT ?? "3000"));
  const app = next({ dev, hostname, port });
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  server.on("upgrade", (request, socket, head) => {
    if (!request.url?.startsWith("/socket.io/"))
      void app.getUpgradeHandler()(request, socket, head);
  });
  const io = new Server(server, {
    maxHttpBufferSize: 8192,
    allowRequest: (req, done) => {
      let allowed = false;
      try {
        allowed =
          !req.headers.origin ||
          new URL(req.headers.origin).host === req.headers.host;
      } catch {}
      done(null, allowed);
    },
  });
  io.use(async (socket, done) => {
    const code = socket.handshake.auth.code;
    if (typeof code !== "string" || !/^[A-F0-9]{6}$/.test(code))
      return done(new Error("Некорректный код."));
    const request = new Request("http://localhost", {
      headers: { cookie: socket.handshake.headers.cookie ?? "" },
    });
    const command = (body: Record<string, unknown>) =>
      transaction((c) => coopRequest(c, request, { ...body, code }));
    try {
      const { data } = await command({ action: "sync" });
      socket.data.command = command;
      socket.data.view = data.view;
      done();
    } catch (error) {
      done(
        Object.assign(
          new Error(
            error instanceof RoomError ? error.message : "Сервис недоступен.",
          ),
          { data: { status: error instanceof RoomError ? error.status : 503 } },
        ),
      );
    }
  });
  io.on("connection", (socket) => {
    const room = socket.data.view.matchId;
    void socket.join(room);
    socket.emit("game:state", socket.data.view);
    socket.to(room).emit("room:updated");
    socket.to(room).emit("player:joined");
    let windowStart = Date.now(),
      count = 0,
      busy = false;
    const aliases: Record<string, { action: string; interaction?: string }> = {
      "player:move": { action: "sync" },
      "player:interact": { action: "interact" },
      "player:ready": { action: "ready" },
      "player:leave": { action: "leave" },
      "item:pickup": { action: "interact", interaction: "pickup" },
      "bridge:repair": { action: "interact", interaction: "repair" },
      "power:select": { action: "interact", interaction: "install" },
    };
    for (const event of ["game:action", ...Object.keys(aliases)])
      socket.on(event, async (payload, reply) => {
        const body = { ...payload, ...aliases[event], matchId: room };
        if (typeof reply !== "function") return;
        if (Date.now() - windowStart >= 1000) {
          count = 0;
          windowStart = Date.now();
        }
        if (++count > 12 || busy)
          return reply({ error: "Повторите запрос.", status: 429 });
        if (
          !body ||
          ![
            "sync",
            "interact",
            "throw",
            "storm",
            "ready",
            "start",
            "leave",
          ].includes(body.action)
        )
          return reply({ error: "Неизвестное действие.", status: 400 });
        busy = true;
        try {
          const { data } = await socket.data.command(body);
          reply(data);
          if (body.action === "leave") {
            socket.to(room).emit("player:left");
            socket.disconnect();
            return;
          }
          const view: RoomView = data.view;
          const previous: RoomView = socket.data.view;
          socket.data.view = view;
          if (!previous.started && view.started)
            socket.emit("game:started", view);
          if (
            previous.game.phase !== "finished" &&
            view.game.phase === "finished"
          )
            socket.emit("game:finished", view);
          if (body.action !== "sync") {
            socket.to(room).emit("room:updated");
            for(const peerId of io.sockets.adapter.rooms.get(room) ?? []) {
              const peer=io.sockets.sockets.get(peerId);
              if(!peer || peer===socket) continue;
              // Membership and session may have changed since the handshake.
              void peer.data.command({action:"sync",matchId:room}).then(({data}:{data:{view:RoomView}})=>{
                if(peer.connected) peer.emit("game:state",data.view);
              }).catch((error:unknown)=>{
                if(error instanceof RoomError && [403,404].includes(error.status)) peer.disconnect();
                else console.error("[socket] peer refresh failed");
              });
            }
            socket.to(room).emit("game:event", { action: body.action });
            if (previous.game.carried !== view.game.carried)
              socket.to(room).emit("item:updated");
          }
          if (body.position) socket.to(room).volatile.emit("player:updated");
        } catch (error) {
          const problem = {
            error:
              error instanceof RoomError ? error.message : "Сервис недоступен.",
            status: error instanceof RoomError ? error.status : 503,
          };
          socket.emit("error", problem);
          reply(problem);
        } finally {
          busy = false;
        }
      });
  });
  server.listen(port, hostname, () => {
    const address = server.address();
    if (address && typeof address === "object") {
      console.log(`District listening on ${hostname}:${address.port}`);
      process.send?.({ port: address.port });
    }
  });
  const shutdown = () =>
    io.close(() => {
      void app.close().finally(() => process.exit(0));
    });
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  if (process.send) process.once("disconnect", shutdown);
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
