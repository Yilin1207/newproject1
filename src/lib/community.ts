import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { ApiError } from "./accounts";
import { isUuid } from "./game-storage";

export async function social(
  client: PoolClient,
  id: string,
  operation: string,
  method: string,
  body: Record<string, unknown>,
) {
  if (operation === "invites" && method === "GET")
    return (
      await client.query(
        `SELECT g.code,a.username FROM room_invites i
    JOIN game_matches g ON g.id=i.match_id JOIN accounts a ON a.player_id=i.sender_id
    WHERE i.recipient_id=$1 AND g.closed_at IS NULL AND NOT g.started AND g.last_seen>now()-interval '20 minutes'
      AND NOT EXISTS(SELECT 1 FROM game_members m WHERE m.match_id=i.match_id AND m.player_id=$1 AND m.left_at IS NULL)
    ORDER BY i.created_at DESC LIMIT 30`,
        [id],
      )
    ).rows;
  if (operation === "invite" && method === "POST") {
    if (!isUuid(body.playerId) || typeof body.code !== "string")
      throw new ApiError(400, "Проверьте код и адресата.");
    const invite = await client.query(
      `INSERT INTO room_invites(match_id,sender_id,recipient_id)
      SELECT g.id,$1,$2 FROM game_matches g JOIN game_members m ON m.match_id=g.id AND m.player_id=$1 AND m.left_at IS NULL
      WHERE g.closed_at IS NULL AND NOT g.started AND g.last_seen>now()-interval '20 minutes' AND g.code=$3
      AND EXISTS(SELECT 1 FROM friendships WHERE accepted AND ((requester_id=$1 AND receiver_id=$2) OR (requester_id=$2 AND receiver_id=$1)))
      ON CONFLICT(match_id,recipient_id) DO UPDATE SET created_at=now(),sender_id=excluded.sender_id`,
      [id, body.playerId, body.code],
    );
    if (!invite.rowCount)
      throw new ApiError(404, "Комната или друг недоступны.");
    return { ok: true };
  }
  if (!operation && method === "GET")
    return (
      await client.query(
        `SELECT f.id,a.username,a.player_id AS "playerId",f.accepted,
    f.receiver_id=$1 AS incoming FROM friendships f JOIN accounts a
    ON a.player_id=CASE WHEN f.requester_id=$1 THEN f.receiver_id ELSE f.requester_id END
    WHERE $1 IN(f.requester_id,f.receiver_id) ORDER BY f.created_at DESC`,
        [id],
      )
    ).rows;
  if (operation === "request" && method === "POST") {
    if (typeof body.username !== "string")
      throw new ApiError(400, "Укажите имя друга.");
    const { rows } = await client.query(
      "SELECT player_id FROM accounts WHERE lower(username)=lower($1) AND NOT blocked",
      [body.username.trim()],
    );
    if (!rows[0]) throw new ApiError(404, "Игрок не найден.");
    if (rows[0].player_id === id)
      throw new ApiError(400, "Укажите другого игрока.");
    const result = await client.query(
      "INSERT INTO friendships(id,requester_id,receiver_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
      [randomUUID(), id, rows[0].player_id],
    );
    if (!result.rowCount) throw new ApiError(409, "Запрос уже существует.");
  } else {
    const key = method === "DELETE" ? operation : body.id;
    if (!isUuid(key)) throw new ApiError(400, "Некорректный запрос.");
    let sql: string;
    if (method === "DELETE")
      sql =
        "DELETE FROM friendships WHERE id=$1 AND $2 IN(requester_id,receiver_id)";
    else if (method === "POST" && operation === "accept")
      sql =
        "UPDATE friendships SET accepted=true WHERE id=$1 AND receiver_id=$2 AND NOT accepted";
    else if (method === "POST" && operation === "reject")
      sql =
        "DELETE FROM friendships WHERE id=$1 AND receiver_id=$2 AND NOT accepted";
    else throw new ApiError(404, "Не найдено.");
    if (!(await client.query(sql, [key, id])).rowCount)
      throw new ApiError(404, "Запрос не найден.");
  }
  return { ok: true };
}
export function pagination(url: URL) {
  const limit = Number(url.searchParams.get("limit") ?? 25),
    offset = Number(url.searchParams.get("offset") ?? 0);
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 100000
  )
    throw new ApiError(400, "Некорректная страница.");
  return [limit, offset];
}
export async function leaderboard(
  c: PoolClient,
  id: string,
  scope: string,
  url: URL,
) {
  if (!["", "friends", "weekly"].includes(scope))
    throw new ApiError(404, "Не найдено.");
  const sort = url.searchParams.get("sort") ?? "score";
  if (!["score", "wins", "experience", "rescues"].includes(sort))
    throw new ApiError(400, "Некорректная сортировка.");
  return (
    await c.query(
      `SELECT a.username,r.player_id AS id,sum(r.score)::int score,count(*) FILTER(WHERE r.score=3)::int wins,
    sum(r.experience)::int experience FROM ranked_results r JOIN accounts a USING(player_id)
    WHERE NOT a.blocked AND ($2::text <> 'weekly' OR r.finished_at>=now()-interval '7 days')
    AND ($2 <> 'friends' OR r.player_id=$1 OR EXISTS (SELECT 1 FROM friendships f WHERE f.accepted
      AND ((f.requester_id=$1 AND f.receiver_id=r.player_id) OR (f.receiver_id=$1 AND f.requester_id=r.player_id))))
    GROUP BY r.player_id,a.username ORDER BY ${sort === "rescues" ? "wins" : sort} DESC,r.player_id LIMIT $3 OFFSET $4`,
      [id, scope, ...pagination(url)],
    )
  ).rows;
}
