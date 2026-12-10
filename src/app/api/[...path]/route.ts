import {readJson} from "@/lib/json-body";
import {
  apiFailure,
  ApiError,
  checkOrigin,
  requireAccount,
} from "@/lib/accounts";
import { transaction } from "@/lib/postgres";
import { social, leaderboard, pagination } from "@/lib/community";
import { isUuid } from "@/lib/game-storage";
import { modifyProfile, ProfileError, readProfile } from "@/lib/profile-server";

type Context = { params: Promise<{ path: string[] }> };
async function handle(request: Request, ctx: Context) {
  try {
    const path = (await ctx.params).path;
    const [resource, key = "", sub = ""] = path;
    const { method } = request;
    const url = new URL(request.url);
    if (method !== "GET") checkOrigin(request);
    const body =
      method === "POST" || method === "PATCH"
        ? await readJson(request)
        : {};
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new ApiError(400, "Некорректный запрос.");
    const data = await transaction(async (c) => {
      const user = await requireAccount(c, request);
      if (resource === "friends" && path.length <= 2)
        return social(c, user.id, key, method, body);
      if (resource === "users" && key === "me" && !sub && method === "PATCH") {
        const allowed = ["name","character","notifications","reducedMotion","volume","sensitivity","quality"];
        if (!Object.keys(body).length || Object.keys(body).some(field => !allowed.includes(field)))
          throw new ApiError(400,"Некорректное поле профиля.");
        await modifyProfile(c, user.id, {
          action: "preferences",
          values: body,
        });
        return readProfile(c, user.id);
      }
      if (method !== "GET" || path.length > 3)
        throw new ApiError(404, "Не найдено.");
      if (resource === "leaderboard" && !sub)
        return leaderboard(c, user.id, key, url);
      if (resource === "games" && isUuid(key) && !sub) {
        const result = await c.query(
          `SELECT m.id,m.mode,m.created_at,m.finished_at,m.world FROM game_matches m
          JOIN game_members p ON m.id=p.match_id WHERE m.id=$1 AND p.player_id=$2`,
          [key, user.id],
        );
        if (!result.rowCount) throw new ApiError(404, "Игра не найдена.");
        return result.rows[0];
      }
      if (
        resource === "users" ||
        (resource === "games" && key === "history" && !sub)
      ) {
        const id = resource === "games" || key === "me" ? user.id : key;
        if (!isUuid(id)) throw new ApiError(404, "Игрок не найден.");
        const record = await c.query(
          "SELECT a.player_id id,a.username,p.display_name,p.character FROM accounts a JOIN players p ON p.id=a.player_id WHERE p.id=$1 AND NOT a.blocked",
          [id],
        );
        if (!record.rowCount) throw new ApiError(404, "Игрок не найден.");
        if (resource === "games" || sub === "games")
          return (
            await c.query(
              `SELECT match_id,mode,score,experience,finished_at,personal_complete,duration_seconds
          FROM ranked_results WHERE player_id=$1 ORDER BY finished_at DESC,match_id LIMIT $2 OFFSET $3`,
              [id, ...pagination(url)],
            )
          ).rows;
        if (sub === "stats") {
          const {
            rows: [row],
          } = await c.query(
            "SELECT * FROM player_statistics WHERE player_id=$1",
            [id],
          );
          const xp = Number(row?.experience ?? 0);
          const {
            rows: [items],
          } = await c.query(
            "SELECT count(*)::int count FROM game_events WHERE player_id=$1 AND event_type='pickup'",
            [id],
          );
          return {
            itemsCollected: items.count,
            successfulRescues: row?.wins ?? 0,
            games: row?.games ?? 0,
            wins: row?.wins ?? 0,
            losses: (row?.games ?? 0) - (row?.wins ?? 0),
            experience: xp,
            level: 1 + Math.floor(xp / 100),
            average: row?.average ?? 0,
            highest: row?.highest ?? 0,
            seconds: Number(row?.seconds ?? 0),
            objectives: row?.objectives ?? 0,
            achievements: (
              await c.query(
                `SELECT d.id,d.name,e.unlocked_at FROM earned_achievements e
            JOIN achievement_definitions d ON d.id=e.achievement_id WHERE e.player_id=$1 ORDER BY e.unlocked_at,d.id`,
                [id],
              )
            ).rows,
          };
        }
        if (!sub)
          return {
            ...record.rows[0],
            ...(id === user.id ? { email: user.email } : {}),
          };
      }
      throw new ApiError(404, "Не найдено.");
    });
    return Response.json(data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return apiFailure(
      error instanceof ProfileError
        ? new ApiError(error.status, error.message)
        : error,
    );
  }
}
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
