"use client";

import { useState } from "react";
import { Card, Confirm, type Perform, type Row } from "./shared";

const templates = [
  "Через 5 минут сервер перезапустится. Успейте закончить партию!",
  "Скоро начнутся технические работы.",
  "Спасибо, что играете в «Наш район»!",
];
export const shortcuts: [string, string][] = [
  ["1–5", "переключить вкладку"],
  ["/", "поиск игры"],
  ["R", "обновить данные"],
  ["Esc", "закрыть подробности"],
];

type Props = { maintenance: string | null; rows: Row[]; players: number; busy: boolean; perform: Perform };

export function ControlTab({ maintenance, rows, players, busy, perform }: Props) {
  const [message, setMessage] = useState("");
  const [broadcast, setBroadcast] = useState("");
  const [idleMinutes, setIdleMinutes] = useState(5);
  const [confirm, setConfirm] = useState("");
  const done = () => setConfirm("");

  // Mirrors cleanupRooms() on the server so the administrator sees what will close before confirming.
  const doomed = rows.filter(r => r.room && (
    r.phase === "finished" || r.room.players.length === 0 || r.idleSeconds >= idleMinutes * 60
  ));

  return <div className="grid gap-5 lg:grid-cols-2">
    <Card title="Режим обслуживания" action={<span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${maintenance === null ? "bg-emerald-100 text-emerald-900" : "bg-amber-100 text-amber-900"}`}>
      {maintenance === null ? "Выключен" : "Включён"}</span>}>
      <p className="text-sm text-muted">Игроки не смогут создавать новые комнаты. Текущие партии продолжатся.</p>
      {maintenance !== null && <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm">Игроки видят: «{maintenance || "Сервер на обслуживании. Новые комнаты временно не создаются."}»</p>}
      <label htmlFor="maintenance-message" className="mt-3 block text-sm">Сообщение для игроков</label>
      <input id="maintenance-message" className="field my-2" maxLength={160} placeholder={maintenance || "Сервер на обслуживании…"}
        value={message} onChange={e => setMessage(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        {maintenance === null
          ? <button className="button-primary" disabled={busy} onClick={() => perform("POST", { action: "maintenance", enabled: true, message }, () => "Режим обслуживания включён.")}>Включить</button>
          : <>
            <button className="button-primary" disabled={busy} onClick={() => perform("POST", { action: "maintenance", enabled: false }, () => "Режим обслуживания выключен.")}>Выключить</button>
            <button className="button-secondary" disabled={busy || !message.trim()} onClick={() => perform("POST", { action: "maintenance", enabled: true, message }, () => "Сообщение обновлено.")}>Сохранить текст</button>
          </>}
      </div>
    </Card>

    <Card title="Сообщение всем игрокам">
      <p className="text-sm text-muted">Появится в строке подсказок у всех, кто сейчас играет: в комнатах сразу, в одиночных играх — в течение нескольких секунд.</p>
      <label htmlFor="broadcast" className="sr-only">Текст сообщения</label>
      <textarea id="broadcast" className="field mt-3 min-h-20 resize-y" maxLength={140} placeholder="Например: через 5 минут перезапуск сервера"
        value={broadcast} onChange={e => setBroadcast(e.target.value)} />
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {templates.map(t => <button key={t} className="rounded-full border border-line bg-white/65 px-3 py-1 text-xs hover:border-[#9bac92]" onClick={() => setBroadcast(t)}>{t}</button>)}
        <span className="ml-auto text-xs tabular-nums text-muted">{broadcast.length}/140</span>
      </div>
      <button className="button-primary mt-3" disabled={busy || !broadcast.trim() || players === 0} onClick={() => setConfirm("broadcast")}>
        {players === 0 ? "Сейчас никто не играет" : `Отправить ${players} игрок${players % 10 === 1 && players % 100 !== 11 ? "у" : "ам"}`}
      </button>
      {confirm === "broadcast" && <Confirm busy={busy} yes="Да, отправить" text={`«${broadcast.trim()}» увидят все игроки онлайн.`} onNo={done}
        onYes={async () => {
          if (await perform("POST", { action: "message", target: "all", text: broadcast }, r => `Сообщение получили игроков: ${r.sent ?? 0}.`)) setBroadcast("");
          done();
        }} />}
    </Card>

    <Card title="Очистка комнат">
      <p className="text-sm text-muted">Закрывает завершённые и пустые комнаты, а также те, где давно нет активности.</p>
      <label htmlFor="idle-minutes" className="mt-3 block text-sm">Без активности дольше</label>
      <select id="idle-minutes" className="field my-2" value={idleMinutes} onChange={e => setIdleMinutes(Number(e.target.value))}>
        {[1, 5, 10, 15, 30].map(m => <option key={m} value={m}>{m} мин</option>)}
      </select>
      <p className="mb-3 text-sm">{doomed.length === 0 ? "Сейчас закрывать нечего." : <>Закроется комнат: <b>{doomed.length}</b>
        <span className="text-muted"> ({doomed.slice(0, 8).map(r => r.title).join(", ")}{doomed.length > 8 ? "…" : ""})</span></>}</p>
      <button className="button-secondary" disabled={busy || doomed.length === 0} onClick={() => setConfirm("cleanup")}>Очистить</button>
      {confirm === "cleanup" && <Confirm busy={busy} yes="Да, очистить" text="Подходящие комнаты закроются для всех участников." onNo={done}
        onYes={() => perform("POST", { action: "cleanup", idleMinutes }, r => `Закрыто комнат: ${r.closed ?? 0}.`).finally(done)} />}
    </Card>

    <Card title="Горячие клавиши">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        {shortcuts.map(([key, text]) => <div key={key} className="contents">
          <dt><kbd className="rounded-md border border-line bg-white px-2 py-0.5 font-mono text-xs shadow-sm">{key}</kbd></dt><dd className="text-muted">{text}</dd>
        </div>)}
      </dl>
      <p className="mt-4 text-xs text-muted">PostgreSQL хранит комнаты, участников, ход партий, результаты и журнал событий.</p>
    </Card>
  </div>;
}
