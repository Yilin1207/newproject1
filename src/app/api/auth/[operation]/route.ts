import {readJson} from "@/lib/json-body";
import {
  account,
  apiFailure,
  ApiError,
  checkOrigin,
  digest,
  hashPassword,
  issueSession,
  requireAccount,
  sessionCookie,
  sessionKey,
  verifyPassword,
} from "@/lib/accounts";
import { guestPlayer } from "@/lib/profile-server";
import { transaction } from "@/lib/postgres";

type Context = { params: Promise<{ operation: string }> };
export async function GET(request: Request, ctx: Context) {
  try {
    if ((await ctx.params).operation !== "me")
      throw new ApiError(404, "Не найдено.");
    return Response.json(await transaction((c) => requireAccount(c, request)), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return apiFailure(error);
  }
}
async function throttle(email: string) {
  const allowed = await transaction(async (c) => {
    await c.query("DELETE FROM auth_attempts WHERE expires_at<=now()");
    for (const [bucket, limit] of [
      ["global", 300],
      [digest(email), 12],
    ] as const) {
      const { rows } = await c.query(
        `INSERT INTO auth_attempts VALUES ($1,1,now()+interval '5 minutes')
        ON CONFLICT(bucket) DO UPDATE SET attempts=auth_attempts.attempts+1 RETURNING attempts`,
        [bucket],
      );
      if (rows[0].attempts > limit) return false;
    }
    return true;
  });
  if (!allowed)
    throw new ApiError(429, "Слишком много попыток. Попробуйте позже.");
}
export async function POST(request: Request, ctx: Context) {
  try {
    checkOrigin(request);
    const { operation } = await ctx.params;
    let cookie: string;
    if (operation === "logout" || operation === "refresh") {
      cookie = await transaction(async (c) => {
        const removed = await c.query(
          `DELETE FROM sessions WHERE token_hash=$1 RETURNING player_id,expires_at>now() AS valid`,
          [sessionKey(request)],
        );
        if (operation === "logout") return sessionCookie(request, "");
        if (!removed.rows[0]?.valid) throw new ApiError(401, "Сессия истекла.");
        return issueSession(c, request, removed.rows[0].player_id);
      });
    } else {
      if (operation !== "register" && operation !== "login")
        throw new ApiError(404, "Не найдено.");
      const body = await readJson(request);
      const email =
        typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = body?.password;
      if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        email.length > 254 ||
        typeof password !== "string" ||
        password.length > 256 ||
        !password
      )
        throw new ApiError(400, "Проверьте почту и пароль.");
      await throttle(email);
      if (operation === "register") {
        const username =
          typeof body.username === "string" ? body.username.trim() : "";
        if (!/^[\p{L}\p{N}_-]{2,24}$/u.test(username) || password.length < 12)
          throw new ApiError(
            400,
            "Имя от 2 до 24 символов, пароль от 12 символов.",
          );
        const hash = await hashPassword(password);
        cookie = await transaction(async (c) => {
          if (await account(c, request))
            throw new ApiError(409, "Вы уже вошли в аккаунт.");
          const guest = await guestPlayer(request, c);
          const claimed = await c.query(
            "UPDATE players SET guest_token_hash=NULL,display_name=CASE WHEN profile_edited THEN display_name ELSE $2 END,profile_edited=true WHERE id=$1 AND guest_token_hash IS NOT NULL",
            [guest.id, username],
          );
          if (!claimed.rowCount)
            throw new ApiError(409, "Профиль уже привязан.");
          const added = await c.query(
            "INSERT INTO accounts(player_id,username,email,password_hash) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
            [guest.id, username, email, hash],
          );
          if (!added.rowCount)
            throw new ApiError(409, "Имя или адрес уже заняты.");
          return issueSession(c, request, guest.id);
        });
      } else {
        const { rows } = await transaction((c) =>
          c.query(
            "SELECT player_id,password_hash,blocked FROM accounts WHERE lower(email)=$1",
            [email],
          ),
        );
        const valid = await verifyPassword(
          password,
          rows[0]?.password_hash ?? "0".repeat(32) + "." + "0".repeat(64),
        );
        if (!valid || !rows[0] || rows[0].blocked)
          throw new ApiError(401, "Неверная почта или пароль.");
        cookie = await transaction((c) =>
          issueSession(c, request, rows[0].player_id),
        );
      }
    }
    return Response.json(
      { ok: true },
      { headers: { "Set-Cookie": cookie, "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiFailure(error);
  }
}
