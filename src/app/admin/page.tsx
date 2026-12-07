"use client";

import { useCallback, useEffect, useRef, useState, type SubmitEvent } from "react";
import { ControlTab } from "./_parts/control";
import { defaultView, GamesTab, sortKeys, type GamesView } from "./_parts/games";
import { LogTab } from "./_parts/log";
import { OverviewTab } from "./_parts/overview";
import { ResultsTab } from "./_parts/results";
import { readPref, SILENT_SECONDS, since, toRows, writePref, type Body, type Overview, type Perform, type Row } from "./_parts/shared";

type Failure = Error & { status?: number };
type Tab = "overview" | "games" | "results" | "log" | "control";

const storageKey = "district.admin.key";
const intervals = [0, 3, 5, 10, 30];
const isTab = (value: string): value is Tab => ["overview", "games", "results", "log", "control"].includes(value);
const isInterval = (value: unknown): value is number => typeof value === "number" && intervals.includes(value);
const isSort = (value: unknown): value is Pick<GamesView, "sort" | "dir"> => !!value && typeof value === "object"
  && sortKeys.includes((value as GamesView).sort) && ["asc", "desc"].includes((value as GamesView).dir);

function remember(key: string | null) {
  try {
    if (key) sessionStorage.setItem(storageKey, key);
    else sessionStorage.removeItem(storageKey);
  } catch {}
}
async function call(key: string, method: "GET" | "POST" | "DELETE", body?: Body) {
  const response = await fetch("/api/admin", {
    method, cache: "no-store", body: body && JSON.stringify(body),
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || "Ошибка сервера."), { status: response.status });
  return data;
}

export default function AdminPage() {
  const [key, setKey] = useState("");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [fetchedAt, setFetchedAt] = useState(0);
  const [now, setNow] = useState(0);
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTabState] = useState<Tab>(() => {
    const hash = typeof location === "undefined" ? "" : location.hash.slice(1);
    return isTab(hash) ? hash : "overview";
  });
  const [refresh, setRefreshState] = useState(() => readPref("refresh", 5, isInterval));
  const [view, setViewState] = useState<GamesView>(() => ({ ...defaultView, ...readPref("sort", { sort: defaultView.sort, dir: defaultView.dir }, isSort) }));
  const [expanded, setExpanded] = useState<string | null>(null);
  const [firstSeen, setFirstSeen] = useState<ReadonlyMap<string, number>>(new Map());
  const searchRef = useRef<HTMLInputElement>(null);
  const signedIn = overview !== null;

  const setTab = useCallback((next: Tab) => {
    setTabState(next);
    try { history.replaceState(null, "", "#" + next); } catch {}
  }, []);
  const setRefresh = (seconds: number) => { setRefreshState(seconds); writePref("refresh", seconds); };
  const setView = useCallback((update: (view: GamesView) => GamesView) => setViewState(current => {
    const next = update(current);
    if (next.sort !== current.sort || next.dir !== current.dir) writePref("sort", { sort: next.sort, dir: next.dir });
    return next;
  }), []);

  /** Remembers when each game first appeared so new ones can be highlighted for a minute. */
  const accept = useCallback((data: Overview, initial: boolean) => {
    const at = Date.now();
    const keys = [...data.solos.map(s => "solo:" + s.id), ...data.rooms.map(r => "room:" + r.matchId)];
    setFirstSeen(seen => new Map(keys.map(k => [k, seen.get(k) ?? (initial ? 0 : at)])));
    setOverview(data);
    setFetchedAt(at);
    setNow(at);
    setOffline(false);
  }, []);
  const logout = useCallback((reason = "") => {
    remember(null);
    setOverview(null);
    setKey("");
    setNotice("");
    setError(reason);
    setFirstSeen(new Map());
  }, []);
  const load = useCallback(async (secret: string, initial = false) => {
    try {
      accept(await call(secret, "GET"), initial);
      return true;
    } catch (e) {
      const failure = e as Failure;
      if (failure.status === 401) logout(failure.message);
      else { setOffline(true); setError(failure.message || "Нет связи с сервером."); }
      return false;
    }
  }, [accept, logout]);

  useEffect(() => {
    let stored = "";
    try { stored = sessionStorage.getItem(storageKey) ?? ""; } catch {}
    if (!stored) return;
    let cancelled = false;
    call(stored, "GET").then((data: Overview) => {
      if (cancelled) return;
      accept(data, true);
      setKey(stored);
    }, (failure: Failure) => {
      if (cancelled) return;
      if (failure.status === 401) logout(failure.message);
      else {
        setKey(stored);
        setError(failure.message || "Не удалось загрузить данные. Повторите вход.");
      }
    });
    return () => { cancelled = true; };
  }, [accept, logout]);

  useEffect(() => {
    if (!refresh || !signedIn || !key) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(key);
    }, refresh * 1000);
    return () => clearInterval(timer);
  }, [refresh, signedIn, key, load]);

  // A one-second clock keeps "updated N s ago" and game timers moving between refreshes.
  useEffect(() => {
    if (!signedIn) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [signedIn]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const players = overview?.stats.players ?? 0;
  useEffect(() => {
    if (!signedIn) return;
    const previous = document.title;
    document.title = `${players ? `(${players}) ` : ""}Админка · Наш район`;
    return () => { document.title = previous; };
  }, [signedIn, players]);

  useEffect(() => {
    if (!signedIn) return;
    function onKey(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement;
      if (event.key === "Escape") { setExpanded(null); if (target.tagName === "INPUT") target.blur(); return; }
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable) return;
      const order: Tab[] = ["overview", "games", "results", "log", "control"];
      if (/^[1-5]$/.test(event.key)) setTab(order[Number(event.key) - 1]);
      else if (event.key === "/") {
        event.preventDefault();
        setTab("games");
        requestAnimationFrame(() => searchRef.current?.focus());
      } else if (event.key === "r" || event.key === "к") void load(key);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [signedIn, key, load, setTab]);

  async function login(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    if (await load(key, true)) {
      remember(key);
      setError("");
    }
    setBusy(false);
  }
  const perform: Perform = async (method, body, success) => {
    setBusy(true);
    setError("");
    setNotice("");
    let ok = false;
    try {
      const data = await call(key, method, body);
      setNotice(success(data.result ?? {}));
      ok = true;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      await load(key);
      setBusy(false);
    }
    return ok;
  };
  const openGame = useCallback((row: Row) => {
    setView(v => ({ ...v, query: row.title, kind: "all", phase: "all", silentOnly: false }));
    setExpanded(row.key);
    setTab("games");
  }, [setTab, setView]);

  if (!overview) return <section className="card mx-auto max-w-md p-7">
    <h1 className="text-2xl font-semibold">Панель администратора</h1>
    {error && <p role="alert" className="mt-4 text-sm text-red-800">{error}</p>}
    <form className="mt-6" onSubmit={login}>
      <label htmlFor="admin-key">Ключ администратора</label>
      <input className="field my-3" id="admin-key" type="password" autoComplete="current-password" required value={key} onChange={e => setKey(e.target.value)} />
      <button className="button-primary w-full" disabled={busy}>Войти</button>
    </form>
  </section>;

  const rows = toRows(overview, firstSeen, now);
  const silent = rows.filter(r => r.phase !== "finished" && r.idleSeconds >= SILENT_SECONDS).length;
  const age = Math.max(0, Math.round((now - fetchedAt) / 1000));
  const stale = offline || age > Math.max(15, refresh * 3);
  const tabs: { id: Tab; label: string; count?: number; alert?: boolean }[] = [
    { id: "overview", label: "Обзор", count: silent || undefined, alert: silent > 0 },
    { id: "games", label: "Игры", count: rows.length },
    { id: "results", label: "Результаты", count: overview.results.length },
    { id: "log", label: "Журнал" },
    { id: "control", label: "Управление", alert: overview.maintenance !== null },
  ];

  return <div className="mx-auto max-w-6xl">
    <header className="mb-4 flex flex-wrap items-center gap-3">
      <div className="mr-auto">
        <h1 className="text-2xl font-semibold">Панель администратора</h1>
        <p className="flex items-center gap-2 text-sm text-muted" aria-live="polite">
          <span aria-hidden className={`size-2 rounded-full ${stale ? "bg-red-600" : "animate-pulse bg-emerald-600"}`} />
          {stale ? "Нет свежих данных" : "На связи"} · обновлено {age < 2 ? "только что" : `${since(age)} назад`}
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <span className="text-muted">Автообновление</span>
        <select className="field min-h-10 w-auto py-2" aria-label="Автообновление" value={refresh} onChange={e => setRefresh(Number(e.target.value))}>
          {intervals.map(s => <option key={s} value={s}>{s ? `каждые ${s} с` : "выключено"}</option>)}
        </select>
      </label>
      <button className="button-secondary min-h-10 px-4" disabled={busy} onClick={() => load(key)} title="Клавиша R">Обновить</button>
      <button className="button-secondary min-h-10 px-4" onClick={() => logout()}>Выйти</button>
    </header>

    {overview.maintenance !== null && <p className="mb-4 flex flex-wrap items-center gap-2 rounded-xl bg-amber-100 px-4 py-3 text-sm text-amber-900">
      <span className="mr-auto">Включён режим обслуживания: новые комнаты не создаются.</span>
      <button className="font-medium underline" onClick={() => setTab("control")}>Управление</button>
    </p>}
    {error && <p role="alert" className="mb-4 flex items-center gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
      <span className="mr-auto">{error}</span><button aria-label="Скрыть ошибку" onClick={() => setError("")}>✕</button>
    </p>}

    <nav className="mb-5 overflow-x-auto border-b border-line" aria-label="Разделы панели">
      <div className="flex min-w-max gap-1" role="tablist">
        {tabs.map((t, i) => <button key={t.id} role="tab" aria-selected={tab === t.id} title={`Клавиша ${i + 1}`} onClick={() => setTab(t.id)}
          className={`-mb-px flex min-h-11 items-center gap-2 border-b-2 px-4 text-sm font-medium transition-colors ${tab === t.id ? "border-forest text-ink" : "border-transparent text-muted hover:text-ink"}`}>
          {t.label}
          {t.count !== undefined && <span className={`rounded-full px-1.5 text-xs tabular-nums ${t.alert ? "bg-amber-200 text-amber-900" : "bg-stone-100 text-muted"}`}>{t.count}</span>}
          {t.alert && t.count === undefined && <span aria-label="требует внимания" className="size-2 rounded-full bg-amber-500" />}
        </button>)}
      </div>
    </nav>

    <div role="tabpanel">
      {tab === "overview" && <OverviewTab overview={overview} rows={rows} now={now} openGame={openGame} goTab={setTab} />}
      {tab === "games" && <GamesTab rows={rows} now={now} busy={busy} perform={perform} notify={setNotice}
        view={view} setView={setView} expanded={expanded} setExpanded={setExpanded} searchRef={searchRef} />}
      {tab === "results" && <ResultsTab results={overview.results} />}
      {tab === "log" && <LogTab log={overview.log} rows={rows} openGame={openGame} />}
      {tab === "control" && <ControlTab maintenance={overview.maintenance} rows={rows} players={overview.stats.players} busy={busy} perform={perform} />}
    </div>

    {notice && <p role="status" className="fixed right-4 bottom-4 left-4 z-30 mx-auto max-w-md rounded-xl bg-forest px-4 py-3 text-sm text-white shadow-lg sm:left-auto">{notice}</p>}
  </div>;
}
