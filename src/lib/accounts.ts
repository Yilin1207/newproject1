import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export class AccountError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
const shared = globalThis as typeof globalThis & { districtAccounts?: DatabaseSync };
function database() {
  if (shared.districtAccounts) return shared.districtAccounts;
  const path = process.env.DISTRICT_ACCOUNT_DB || resolve("data", "accounts.sqlite");
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS accounts (username TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES accounts, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS friendships (
      sender TEXT NOT NULL REFERENCES accounts, recipient TEXT NOT NULL REFERENCES accounts,
      accepted INTEGER NOT NULL DEFAULT 0, CHECK(sender <> recipient)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS friend_pair ON friendships(min(sender,recipient), max(sender,recipient));
  `);
  shared.districtAccounts = db;
  return db;
}
export const sessionSeconds = 30 * 86400;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
export function currentUser(token?: string) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return undefined;
  const row = database().prepare("SELECT username FROM sessions WHERE digest=? AND expires>?").get(digest(token), Date.now());
  return row?.username as string | undefined;
}
export function logout(token?: string) {
  if (token) database().prepare("DELETE FROM sessions WHERE digest=?").run(digest(token));
}
function usernameOf(value: unknown) {
  const name = typeof value === "string" ? value.trim().normalize("NFC").toLowerCase() : "";
  if (!/^[a-zа-яё0-9_]{3,24}$/u.test(name)) throw new AccountError("Логин должен содержать от 3 до 24 букв, цифр или подчёркиваний.", 400);
  return name;
}
const attempts = new Map<string, { count: number; until: number }>();
let hashing = 0;
export async function authenticate(register: boolean, login: unknown, password: unknown) {
  const username = usernameOf(login);
  if (typeof password !== "string" || password.length > 128 || password.length < (register ? 8 : 1))
    throw new AccountError("Введите пароль длиной от 8 до 128 символов.", 400);
  const now = Date.now();
  for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
  const attempt = attempts.get(username) ?? { count: 0, until: now + 60_000 };
  if (attempt.count >= 10 || hashing >= 4 || attempts.size >= 5000) throw new AccountError("Слишком много попыток. Попробуйте через минуту.", 429);
  attempt.count++;
  attempts.set(username, attempt);
  const db = database();
  const account = db.prepare("SELECT salt,hash FROM accounts WHERE username=?").get(username);
  const salt = register || !account ? randomBytes(16).toString("hex") : String(account.salt);
  hashing++;
  let hash: Buffer;
  try {
    hash = await new Promise<Buffer>((ok, fail) => scrypt(password, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 },
      (error, key) => error ? fail(error) : ok(key)));
  } finally { hashing--; }
  if (register) {
    const inserted = db.prepare("INSERT INTO accounts VALUES(?,?,?) ON CONFLICT(username) DO NOTHING").run(username, salt, hash.toString("hex"));
    if (!inserted.changes) throw new AccountError("Этот логин уже занят.", 409);
  } else if (!account || !timingSafeEqual(hash, Buffer.from(String(account.hash), "hex"))) {
    throw new AccountError("Неверный логин или пароль.", 401);
  }
  attempts.delete(username);
  const token = randomBytes(32).toString("hex");
  db.prepare("DELETE FROM sessions WHERE expires<=?").run(now);
  db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(digest(token), username, now + sessionSeconds * 1000);
  return { username, token };
}
export function friendshipLists(username: string) {
  const rows = database().prepare(`SELECT sender,recipient,accepted FROM friendships
    WHERE sender=? OR recipient=? ORDER BY CASE WHEN sender=? THEN recipient ELSE sender END`).all(username, username, username);
  const friends: string[] = [], incoming: string[] = [], outgoing: string[] = [];
  for (const row of rows) {
    const sent = row.sender === username;
    const list = row.accepted ? friends : sent ? outgoing : incoming;
    list.push(String(sent ? row.recipient : row.sender));
  }
  return { friends, incoming, outgoing };
}
export function friendsWith(username: string, other: string) {
  return !!database().prepare(`SELECT 1 FROM friendships WHERE accepted=1
    AND ((sender=? AND recipient=?) OR (sender=? AND recipient=?))`).get(username, other, other, username);
}
export function changeFriendship(username: string, action: string, value: unknown) {
  const other = usernameOf(value);
  if (other === username) throw new AccountError("Введите логин другого игрока.", 400);
  const db = database();
  if (action === "request") {
    if (!db.prepare("SELECT 1 FROM accounts WHERE username=?").get(other)) throw new AccountError("Игрок с таким логином не найден.", 404);
    db.prepare("INSERT INTO friendships(sender,recipient) VALUES(?,?) ON CONFLICT DO NOTHING").run(username, other);
  } else if (action === "accept" || action === "decline") {
    const sql = action === "accept" ? "UPDATE friendships SET accepted=1" : "DELETE FROM friendships";
    db.prepare(sql + " WHERE sender=? AND recipient=? AND accepted=0").run(other, username);
  } else throw new AccountError("Неизвестное действие.", 400);
}
