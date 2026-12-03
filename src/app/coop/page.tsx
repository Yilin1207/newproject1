"use client";

import AccountFriends from "@/components/AccountFriends";
import { useAccount } from "@/components/AccountProvider";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { characters, saveCoopResult, useDemo, useDemoReady } from "@/lib/demo-store";
import type { GameAction, RoomView } from "@/lib/coop-types";
import type { GameState, Vec3 } from "@/game/model";

const Game = dynamic(() => import("@/game/Game"), { ssr: false });
const storageKey = "district.coop.session";
type Ticket = { code: string; token: string };
type Command = { action: GameAction; position: Vec3; facing?: Vec3 };

async function request(body: object, token = "") {
  const response = await fetch("/api/coop", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data as { view: RoomView; token?: string };
}
function remember(ticket: Ticket | null) {
  try {
    if (ticket) sessionStorage.setItem(storageKey, JSON.stringify(ticket));
    else sessionStorage.removeItem(storageKey);
  } catch {}
}
export default function CoopPage() {
  const profile = useDemo();
  const profileReady = useDemoReady();
  const { account, refresh } = useAccount();
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [view, setView] = useState<RoomView | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const disabled = busy || restoring || !profileReady;
  const position = useRef<Vec3 | undefined>(undefined);
  const pending = useRef<Command[]>([]);
  const reset = useCallback(() => {
    remember(null);
    pending.current = [];
    position.current = undefined;
    setTicket(null);
    setView(null);
  }, []);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const stored = JSON.parse(sessionStorage.getItem(storageKey) || "null");
        if (typeof stored?.token === "string" && stored.token.length > 0 &&
          typeof stored.code === "string" && /^[A-F0-9]{6}$/.test(stored.code)) {
          try {
            const data = await request({ code: stored.code, action: "sync" }, stored.token);
            if (!cancelled) { setView(data.view); setTicket(stored); }
          } catch (e) {
            if (cancelled) return;
            const problem = e as Error & { status?: number };
            if (problem.status === 403 || problem.status === 404) remember(null);
            else setTicket(stored);
          }
        } else if (stored !== null) remember(null);
      } catch { remember(null); }
      finally { if (!cancelled) setRestoring(false); }
    }, 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);
  useEffect(() => {
    if (!ticket) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function sync(session: Ticket) {
      const command = pending.current.shift();
      try {
        const data = await request({ code: session.code, ...(command ?? { action: "sync", position: position.current }) }, session.token);
        if (!stopped) { setView(data.view); setError(""); }
      } catch (e) {
        if (!stopped) {
          const problem = e as Error & { status?: number };
          setError(problem.message || "Потеряна связь с сервером.");
          if (problem.status === 403 || problem.status === 404) { reset(); return; }
        }
      }
      if (!stopped) timer = setTimeout(() => sync(session), 180);
    }
    void sync(ticket);
    return () => { stopped = true; clearTimeout(timer); };
  }, [ticket, reset]);
  async function enter(action: "create" | "join" | "invite" | "acceptInvite" | "resume", options: { friend?: string; code?: string; matchId?: string } = {}) {
    if (disabled) return;
    setBusy(true);
    setError("");
    try {
      const data = await request({ action, code, name: profile.name, character: profile.character, ...options });
      const session = { code: data.view.code, token: data.token! };
      remember(session);
      setView(data.view);
      setTicket(session);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); void refresh(); }
  }
  async function leave() {
    if (!ticket) return;
    try {
      await request({ action: "leave", code: ticket.code }, ticket.token);
      reset();
      void refresh();
    } catch (e) { setError((e as Error).message); }
  }
  const move = useCallback((p: Vec3) => { position.current = p; }, []);
  const act = useCallback((action: GameAction, p: Vec3, facing?: Vec3) => {
    if (pending.current.length < 4) pending.current.push({ action, position: { ...p }, facing: facing && { ...facing } });
  }, []);
  if (view?.started && ticket) return <Game character={view.game.character} name={view.selfName} hints={profile.notifications}
    reducedMotion={profile.reducedMotion} coop={{ view, move, act, error }} onExit={leave}
    onComplete={(game: GameState) => saveCoopResult(view.matchId, game)} />;
  return <><section className="card mx-auto max-w-xl p-7">
    <h1 className="text-2xl font-semibold">Игра вдвоём</h1>
    {restoring && <p role="status" className="my-3">Восстанавливаем подключение…</p>}
    {error && <p role="alert" className="my-3">{error}</p>}
    {ticket ? <>
      {view?.invited ? <p className="mt-5" role="status">Приглашение отправлено игроку <strong>{view.invited}</strong>. Когда друг примет его, начнётся игра.</p> : <>
      <p className="mt-5">Передайте другу код комнаты</p>
      <strong className="block my-3 text-3xl tracking-widest">{ticket.code}</strong>
      <p>Когда второй игрок войдёт по коду, начнётся общая подготовка района.</p></>}
      <button className="button-secondary mt-5" onClick={leave}>Покинуть комнату</button>
    </> : <>
      <p className="my-4">Выберите героя в профиле, создайте комнату и передайте код другу. Оба игрока должны открыть один сервер.</p>
      <p className="mb-4">{account?.username ?? profile.name} · {characters.find(c => c.id === profile.character)?.name}</p>
      <button disabled={disabled} className="button-primary" onClick={() => enter("create")}>Создать комнату на двоих</button>
      <form className="mt-6" onSubmit={e => { e.preventDefault(); void enter("join"); }}>
        <label htmlFor="coop-code">Код комнаты друга</label>
        <input id="coop-code" className="field my-2" value={code} maxLength={6} pattern="[A-F0-9]{6}" required onChange={e => setCode(e.target.value.toUpperCase())} />
        <button disabled={disabled} className="button-secondary">Присоединиться</button>
      </form>
    </>}
    <Link className="block mt-6 underline" href="/lobby">В лобби</Link>
  </section>
    {!ticket && <AccountFriends busy={disabled} invite={friend => void enter("invite", { friend })}
      join={(room, resume) => void enter(resume ? "resume" : "acceptInvite", room)} />}
  </>;
}
