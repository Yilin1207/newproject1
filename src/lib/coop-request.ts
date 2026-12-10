import type { PoolClient } from "pg";
import { guestPlayer } from "./profile-server";
import { roomCommand, RoomError } from "./coop-server";

export async function coopRequest(
  client: PoolClient,
  request: Request,
  body: Record<string, unknown>,
) {
  if ("game" in body || "world" in body || "score" in body || "inventory" in body)
    throw new RoomError("Отправьте действие игрока.", 400);
  const player = await guestPlayer(request, client);
  if (player.cookie && body.action !== "create" && body.action !== "join")
    throw new RoomError("Нет доступа к комнате.", 403);
  if (body.action === "resume") {
    const { rows: [room] } = await client.query(
      `SELECT g.id, g.code FROM game_members m JOIN game_matches g ON g.id=m.match_id
       WHERE m.player_id=$1 AND m.left_at IS NULL AND g.mode='coop' AND g.closed_at IS NULL
         AND g.last_seen >= clock_timestamp() - interval '20 minutes'
         AND ($2::text IS NULL OR g.code=$2)
       ORDER BY m.joined_at DESC, m.id LIMIT 1`, [player.id, body.code || null],
    );
    if (!room) throw new RoomError("Нет активной комнаты.", 404);
    body = { action: "sync", code: room.code, matchId: room.id };
  }
  const result = await roomCommand(client, body, player.id);
  if ("view" in result)
    return { data: { view: result.view }, cookie: player.cookie };
  return { data: { ok: true }, cookie: player.cookie };
}
