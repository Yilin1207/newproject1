"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { actionId } from "@/lib/action-id";
import { io } from "socket.io-client";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { characters, refreshProfile, useDemo, useDemoReady } from "@/lib/demo-store";
import type { GameAction, RoomView } from "@/lib/coop-types";
import type { Vec3 } from "@/game/model";

const Game = dynamic(() => import("@/game/Game"), { ssr: false });
type Ticket = { code: string };
type Command = { actionId: string; action: GameAction; position: Vec3; facing?: Vec3 };

async function request(body: object) {
  const response = await fetch("/api/coop", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data as { view: RoomView };
}
export default function CoopPage() { return <Suspense fallback={<p>Загрузка комнаты…</p>}><CoopRoom /></Suspense>; }
function CoopRoom() {
  const invite=useSearchParams().get("code") ?? "";
  const profile = useDemo();
  const ready = useDemoReady();
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [view, setView] = useState<RoomView | null>(null);
  const [code, setCode] = useState(/^[A-F0-9]{6}$/.test(invite) ? invite : "");
  const [error, setError] = useState("");
  const [generation,setGeneration]=useState(0);
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState(false);
  const position = useRef<Vec3 | undefined>(undefined);
  const pending = useRef<Command[]>([]);
  const reset = useCallback(() => {
    pending.current = [];
    position.current = undefined;
    setTicket(null);
    setView(null);
  }, [setTicket,setView]);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    request({ action: "resume", code: invite })
      .then(({ view }) => { if (!cancelled) { setView(view); setTicket({ code: view.code }); } })
      .catch(e => { if (!cancelled && e.status !== 404) setError(e.message); })
      .finally(() => { if (!cancelled) setRestored(true); });
    return () => { cancelled = true; };
  }, [ready, invite]);
  useEffect(() => {
    if (!ticket) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const socket = io({auth:{code:ticket.code},transports:["websocket"]});
    const receive=(next:RoomView)=>setView(current=>current?.matchId===next.matchId && (current.revision ?? 0)>(next.revision ?? 0) ? current : next);
    let sending = false;
    async function sync() {
      if(stopped || sending || !socket.connected) return;
      clearTimeout(timer);
      sending = true;
      const command = pending.current[0];
      try {
        const data = await socket.timeout(6000).emitWithAck("game:action", command ?? {action:"sync",position:position.current});
        if(stopped) return;
        if (data.error) {
          if (data.status===409 && command?.action !== "storm") {
            position.current=undefined;
            const restored=await socket.timeout(6000).emitWithAck("game:action",{action:"sync"});
            if(!stopped && restored.view){setView(restored.view);setGeneration(n=>n+1);}
          }
          if (data.status === 403 || data.status === 404) reset();
          if (command && data.status < 500 && data.status !== 429) pending.current.shift();
          setError(data.error);
        } else {
          if(command) pending.current.shift();
          receive(data.view);
          setError("");
        }
      } catch { if(!stopped) setError("Восстанавливаем связь…"); }
      finally { sending=false; if(!stopped) timer=setTimeout(sync,180); }
    }
    socket.on("game:state", (next: RoomView)=>{receive(next);void sync();});
    socket.on("room:updated",sync);
    socket.on("disconnect",()=>setError("Восстанавливаем связь…"));
    socket.on("connect_error",e=>{
      setError(e.message);
      const status=(e as Error & {data?:{status:number}}).data?.status;
      if(status===403 || status===404) reset();
      else if(!socket.active) timer=setTimeout(()=>socket.connect(),1500);
    });
    return () => { stopped=true; clearTimeout(timer); socket.removeAllListeners(); socket.disconnect(); };
  }, [ticket, reset]);
  async function enter(action: "create" | "join") {
    setBusy(true);
    setError("");
    try {
      const data = await request({ action, code, manualStart:true, name: profile.name, character: profile.character });
      const session = { code: data.view.code };
      setView(data.view);
      setTicket(session);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function leave() {
    if (!ticket) return;
    try {
      await request({ action: "leave", code: ticket.code });
      reset();
    } catch (e) { setError((e as Error).message); }
  }
  const move = useCallback((p: Vec3) => { position.current = p; }, []);
  const act = useCallback((action: GameAction, p: Vec3, facing?: Vec3) => {
    if (pending.current.length < 4) pending.current.push({ actionId: actionId(), action, position: { ...p }, facing: facing && { ...facing } });
  }, []);
  if (view?.started && ticket) return <Game key={generation} character={view.game.character} name={profile.name} hints={profile.notifications}
    reducedMotion={profile.reducedMotion} coop={{ view, move, act, error }} onExit={leave}
    onComplete={refreshProfile} />;
  return <section className="card mx-auto max-w-xl p-7">
    <h1 className="text-2xl font-semibold">Игра вдвоём</h1>

    {error && <p role="alert" className="my-3">{error}</p>}
    {ticket ? <>
      <p className="mt-5">Передайте другу код комнаты</p>
      <strong className="block my-3 text-3xl tracking-widest">{ticket.code}</strong>
      {view?.manualStart ? <div className="space-y-2">
        <p>{view.partner ? view.partner.name + (view.partnerReady ? " · готов" : " · выбирает") : "Ожидаем второго игрока."}</p>
        <button className="button-secondary" onClick={async()=>{
          try {setView((await request({code:ticket.code,action:"ready",ready:!view.ready})).view);} catch(e){setError((e as Error).message);}
        }}>{view.ready ? "Отменить готовность" : "Я готов"}</button>
        {view.host && <button className="button-primary" disabled={!view.ready || !view.partnerReady} onClick={async()=>{
          try {setView((await request({code:ticket.code,action:"start"})).view);} catch(e){setError((e as Error).message);}
        }}>Начать игру</button>}
      </div> : <p>Когда второй игрок войдёт по коду, начнётся общая подготовка района.</p>}
      <button className="button-secondary mt-5" onClick={leave}>Покинуть комнату</button>
    </> : <>
      <p className="my-4">Выберите героя в профиле, создайте комнату и передайте код другу. Оба игрока должны открыть один сервер.</p>
      <p className="mb-4">{profile.name} · {characters.find(c => c.id === profile.character)?.name}</p>
      <button disabled={busy || !ready || !restored} className="button-primary" onClick={() => enter("create")}>Создать комнату на двоих</button>
      <form className="mt-6" onSubmit={e => { e.preventDefault(); void enter("join"); }}>
        <label htmlFor="coop-code">Код комнаты друга</label>
        <input id="coop-code" className="field my-2" value={code} maxLength={6} pattern="[A-F0-9]{6}" required onChange={e => setCode(e.target.value.toUpperCase())} />
        <button disabled={busy || !ready || !restored} className="button-secondary">Присоединиться</button>
      </form>
    </>}
    <Link className="block mt-6 underline" href="/lobby">В лобби</Link>
  </section>;
}
