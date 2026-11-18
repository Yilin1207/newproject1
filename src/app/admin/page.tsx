"use client";

import { useState } from "react";
import type { listRooms } from "@/lib/coop-server";

type Rooms = ReturnType<typeof listRooms>;
const phases = { waiting: "Ожидает игрока", preparing: "Подготовка", storm: "Гроза", finished: "Завершена" };

export default function AdminPage() {
  const [key, setKey] = useState("");
  const [rooms, setRooms] = useState<Rooms | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState("");
  async function refresh(close?: Rooms[number]) {
    setBusy(true);
    setError("");
    try {
      const headers = { Authorization: "Bearer " + key, "Content-Type": "application/json" };
      if (close) {
        const response = await fetch("/api/admin", { method: "DELETE", headers, body: JSON.stringify({ code: close.code, matchId: close.matchId }) });
        if (!response.ok && response.status !== 404) throw new Error((await response.json()).error);
        setConfirm("");
      }
      const response = await fetch("/api/admin", { headers, cache: "no-store" });
      const data = await response.json();
      if (!response.ok) { setRooms(null); throw new Error(data.error); }
      setRooms(data.rooms);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="card mx-auto max-w-3xl p-7">
    <h1 className="text-2xl font-semibold">Панель администратора</h1>
    {error && <p role="alert" className="my-4">{error}</p>}
    {rooms === null ? <form className="mt-6" onSubmit={e => { e.preventDefault(); void refresh(); }}>
      <label htmlFor="admin-key">Ключ администратора</label>
      <input className="field my-3" id="admin-key" type="password" autoComplete="current-password" required value={key} onChange={e => setKey(e.target.value)} />
      <button className="button-primary" disabled={busy}>Войти</button>
    </form> : <>
      <div className="my-5 flex flex-wrap items-center gap-3">
        <h2 className="mr-auto font-semibold">Сетевые комнаты · {rooms.length}</h2>
        <button className="button-secondary" disabled={busy} onClick={() => refresh()}>Обновить</button>
        <button className="button-secondary" disabled={busy} onClick={() => { setRooms(null); setKey(""); setConfirm(""); setError(""); }}>Выйти</button>
      </div>
      {rooms.length === 0 && <p>Сейчас нет сетевых комнат.</p>}
      <ul>{rooms.map(room => <li key={room.matchId} className="border-t border-line py-4">
        <strong>{room.code}</strong> · {phases[room.phase as keyof typeof phases]}
        <p className="my-2">Игроки ({room.players.length}/2) · {room.players.join(", ")}</p>
        {confirm === room.matchId ? <div className="flex flex-wrap items-center gap-2">
          <p>Игра завершится для обоих участников. Закрыть комнату?</p>
          <button className="button-primary" disabled={busy} onClick={() => refresh(room)}>Да, закрыть</button>
          <button className="button-secondary" disabled={busy} onClick={() => setConfirm("")}>Отмена</button>
        </div> : <button className="button-secondary" disabled={busy} onClick={() => setConfirm(room.matchId)}>Закрыть комнату</button>}
      </li>)}</ul>
    </>}
  </section>;
}
