import { argon2, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function apiFailure(error: unknown) {
  if (error instanceof ApiError)
    return Response.json({ error: error.message }, { status: error.status });
  console.error(
    "[account API]",
    error instanceof Error ? error.name : "unknown",
  );
  return Response.json(
    { error: "Сервис временно недоступен." },
    { status: 503 },
  );
}
export function checkOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const url = new URL(request.url);
  const expected =
    process.env.PUBLIC_ORIGIN ??
    url.protocol + "//" + (request.headers.get("host") ?? url.host);
  if (origin && origin !== expected)
    throw new ApiError(403, "Недопустимый источник запроса.");
}
export const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export function sessionKey(request: Request) {
  const token = request.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)district_session=([0-9a-f]{64})(?:;|$)/)?.[1];
  return token ? digest(token) : null;
}
export async function account(client: PoolClient, request: Request) {
  const key = sessionKey(request);
  if (!key) return null;
  const { rows } = await client.query<{
    id: string;
    username: string;
    email: string;
  }>(
    `SELECT a.player_id id,a.username,a.email
    FROM sessions s JOIN accounts a USING(player_id) WHERE s.token_hash=$1 AND s.expires_at>now() AND NOT a.blocked`,
    [key],
  );
  return rows[0] ?? null;
}
export async function requireAccount(client: PoolClient, request: Request) {
  const user = await account(client, request);
  if (!user) throw new ApiError(401, "Войдите в аккаунт.");
  return user;
}
export function sessionCookie(request: Request, token: string) {
  const secure =
    new URL(request.url).protocol === "https:" ||
    process.env.COOKIE_SECURE === "true";
  return `district_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${token ? 2592000 : 0}${secure ? "; Secure" : ""}`;
}
export async function issueSession(
  client: PoolClient,
  request: Request,
  id: string,
) {
  const eligible = await client.query(
    "SELECT player_id FROM accounts WHERE player_id=$1 AND NOT blocked FOR SHARE",
    [id],
  );
  if (!eligible.rowCount) throw new ApiError(401, "Сессия недоступна.");
  const token = randomBytes(32).toString("hex");
  await client.query("DELETE FROM sessions WHERE expires_at <= now()");
  await client.query(
    "INSERT INTO sessions(token_hash,player_id,expires_at) VALUES ($1,$2,now()+interval '30 days')",
    [digest(token), id],
  );
  return sessionCookie(request, token);
}
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    argon2(
      "argon2id",
      {
        message: password,
        nonce: salt,
        parallelism: 1,
        memory: 19456,
        passes: 2,
        tagLength: 32,
      },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  );
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return (
    salt.toString("hex") + "." + (await derive(password, salt)).toString("hex")
  );
}
export async function verifyPassword(password: string, stored: string) {
  const [salt, key] = stored.split(".");
  return timingSafeEqual(
    await derive(password, Buffer.from(salt, "hex")),
    Buffer.from(key, "hex"),
  );
}
