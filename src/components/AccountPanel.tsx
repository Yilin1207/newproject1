"use client";
import { useState, useEffect, type FormEvent } from "react";
import Link from "next/link";

async function api(path: string, method = "GET", body?: object) {
  const result = await fetch("/api/" + path, {
    method,
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const data = await result.json();
  if (!result.ok)
    throw Object.assign(new Error(data.error), { status: result.status });
  return data;
}
type Friend = {
  id: string;
  playerId: string;
  username: string;
  incoming: boolean;
  accepted: boolean;
};
type Stats = {
  level: number;
  experience: number;
  games: number;
  wins: number;
  achievements: { id: string; name: string }[];
};
export default function AccountPanel() {
  const [user, setUser] = useState<{ username: string } | null>(null);
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [error, setError] = useState(""),
    [friends, setFriends] = useState<Friend[]>([]);
  const [stats, setStats] = useState<Stats | null>(null),
    [leaders, setLeaders] = useState<
      { id: string; username: string; score: number }[]
    >([]);
  const [invites, setInvites] = useState<{ code: string; username: string }[]>(
    [],
  );
  const [inviteCode, setInviteCode] = useState("");
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const me = await api("auth/me");
        if (!active) return;
        setUser(me);
        const [f, s, l, i] = await Promise.all([
          api("friends"),
          api("users/me/stats"),
          api("leaderboard?limit=5"),
          api("friends/invites"),
        ]);
        if (active) {
          setFriends(f);
          setStats(s);
          setLeaders(l);
          setInvites(i);
        }
      } catch (e) {
        if (active && (e as { status?: number }).status !== 401)
          setError((e as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);
  async function submit(path: string, method: string, values?: object) {
    setBusy(true);
    setError("");
    try {
      await api(path, method, values);
      if (path.startsWith("auth/")) {
        location.reload();
      } else setFriends(await api("friends"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function form(e: FormEvent<HTMLFormElement>, path: string) {
    e.preventDefault();
    void submit(
      path,
      "POST",
      Object.fromEntries(new FormData(e.currentTarget)),
    );
  }
  return (
    <section className="card p-5 space-y-3" aria-label="Аккаунт и друзья">
      <h2 className="font-semibold">
        {user ? user.username : "Аккаунт жителя"}
      </h2>
      {loading ? (
        <p role="status">Загрузка…</p>
      ) : user ? (
        <>
          {stats && (
            <p>
              Уровень {stats.level} · {stats.experience} XP · Игр {stats.games}{" "}
              · Спасено районов {stats.wins}
            </p>
          )}
          {stats?.achievements.map((a) => (
            <p key={a.id}>{a.name}</p>
          ))}
          <h3>Друзья</h3>
          {invites.map((i) => (
            <p key={i.code}>
              {i.username} приглашает в комнату{" "}
              <Link className="underline" href={"/coop?code=" + i.code}>
                {i.code}
              </Link>
            </p>
          ))}
          {friends.some((f) => f.accepted) && (
            <label>
              Код вашей комнаты
              <input
                className="field"
                value={inviteCode}
                maxLength={6}
                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
              />
            </label>
          )}
          {friends.length === 0 && <p>Пока нет друзей или заявок.</p>}
          {friends.map((f) => (
            <div key={f.id}>
              {f.username} ·{" "}
              {f.accepted
                ? "Друг"
                : f.incoming
                  ? "Входящая заявка"
                  : "Заявка отправлена"}
              {f.accepted && (
                <button
                  disabled={busy || inviteCode.length !== 6}
                  className="button-secondary"
                  onClick={() =>
                    submit("friends/invite", "POST", {
                      playerId: f.playerId,
                      code: inviteCode,
                    })
                  }
                >
                  Пригласить
                </button>
              )}
              {f.incoming && !f.accepted && (
                <button
                  className="button-secondary"
                  disabled={busy}
                  onClick={() => submit("friends/accept", "POST", { id: f.id })}
                >
                  Принять
                </button>
              )}
              <button
                className="button-secondary"
                disabled={busy}
                onClick={() => submit("friends/" + f.id, "DELETE")}
              >
                {f.accepted ? "Удалить" : "Отменить"}
              </button>
            </div>
          ))}
          <form onSubmit={(e) => form(e, "friends/request")}>
            <label>
              Имя друга
              <input name="username" className="field" required />
            </label>
            <button disabled={busy} className="button-secondary">
              Отправить заявку
            </button>
          </form>
          <h3>Лидеры района</h3>
          {leaders.length ? (
            <ol>
              {leaders.map((l) => (
                <li key={l.id}>
                  {l.username} · {l.score}
                </li>
              ))}
            </ol>
          ) : (
            <p>Завершите первую игру.</p>
          )}
          <button
            disabled={busy}
            className="button-secondary"
            onClick={() => submit("auth/logout", "POST")}
          >
            Выйти из аккаунта
          </button>
        </>
      ) : (
        <>
          <p>Войдите, чтобы играть с этим профилем на другом устройстве.</p>
          <form onSubmit={(e) => form(e, "auth/" + mode)} className="space-y-2">
            {mode === "register" && (
              <label>
                Имя аккаунта
                <input
                  className="field"
                  name="username"
                  autoComplete="username"
                  required
                  minLength={2}
                  maxLength={24}
                />
              </label>
            )}
            <label>
              Почта
              <input
                className="field"
                type="email"
                name="email"
                autoComplete="email"
                required
              />
            </label>
            <label>
              Пароль
              <input
                className="field"
                type="password"
                name="password"
                autoComplete={
                  mode === "register" ? "new-password" : "current-password"
                }
                minLength={mode === "register" ? 12 : 1}
                maxLength={256}
                required
              />
            </label>
            <button className="button-primary" disabled={busy}>
              {mode === "login" ? "Войти" : "Создать аккаунт"}
            </button>
          </form>
          <button
            className="underline"
            disabled={busy}
            onClick={() => setMode(mode === "login" ? "register" : "login")}
          >
            {mode === "login" ? "Регистрация" : "У меня есть аккаунт"}
          </button>
        </>
      )}
      <Link className="button-secondary" href="/coop">
        Пригласить друга
      </Link>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
