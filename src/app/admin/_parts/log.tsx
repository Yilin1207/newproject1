"use client";

import { useState } from "react";
import { Chips, csv, download, linkButton, time, type LogEvent, type Row } from "./shared";

type Kind = "all" | LogEvent["kind"];
const kinds: Record<LogEvent["kind"], { label: string; icon: string }> = {
  create: { label: "Создание", icon: "＋" },
  join: { label: "Вход", icon: "→" },
  leave: { label: "Выход", icon: "←" },
  expired: { label: "Истекли", icon: "⌛" },
  admin: { label: "Администратор", icon: "★" },
};

export function LogTab({ log, rows, openGame }: { log: LogEvent[]; rows: Row[]; openGame: (row: Row) => void }) {
  const [kind, setKind] = useState<Kind>("all");
  const [query, setQuery] = useState("");
  const [oldFirst, setOldFirst] = useState(false);
  const text = query.trim().toLowerCase();
  const list = log.filter(e => (kind === "all" || e.kind === kind) && (!text || e.text.toLowerCase().includes(text)));
  if (oldFirst) list.reverse();
  const live = new Map(rows.filter(r => r.room).map(r => [r.room!.code, r]));

  function exportLog() {
    download("журнал.csv", csv([["Время", "Тип", "Комната", "Событие"], ...list.map(e => [new Date(e.at).toLocaleString("ru-RU"), kinds[e.kind].label, e.code ?? "", e.text])]));
  }

  return <section aria-labelledby="log-title" className="grid gap-4">
    <h2 id="log-title" className="sr-only">Журнал событий</h2>
    <div className="card flex flex-wrap items-center gap-2 p-4">
      <input className="field min-h-10 flex-1 py-2 sm:max-w-72" type="search" placeholder="Поиск по журналу" aria-label="Поиск по журналу"
        value={query} onChange={e => setQuery(e.target.value)} />
      <Chips label="Тип события" value={kind} onChange={setKind} options={[
        { id: "all", label: "Все", count: log.length },
        ...Object.entries(kinds).map(([id, k]) => ({ id: id as Kind, label: k.label, count: log.filter(e => e.kind === id).length })),
      ]} />
      <div className="ml-auto flex items-center gap-4">
        <button className={linkButton} onClick={() => setOldFirst(!oldFirst)}>{oldFirst ? "Сначала старые ↑" : "Сначала новые ↓"}</button>
        <button className={linkButton} onClick={exportLog} disabled={!list.length}>Скачать CSV</button>
      </div>
    </div>
    <div className="card">
      {list.length === 0 ? <p className="p-8 text-center text-muted">{log.length ? "Ничего не найдено." : "Пока ничего не произошло."}</p>
        : <ol className="text-sm">{list.map((event, i) => {
          const room = event.code ? live.get(event.code) : undefined;
          return <li key={event.at + ":" + i} className="flex items-start gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
            <time className="w-16 shrink-0 text-xs leading-5 text-muted tabular-nums">{time(event.at)}</time>
            <span aria-label={kinds[event.kind].label} title={kinds[event.kind].label}
              className={`grid size-5 shrink-0 place-items-center rounded-full text-[11px] ${event.kind === "admin" ? "bg-forest text-white" : "bg-stone-100 text-muted"}`}>{kinds[event.kind].icon}</span>
            <span className={`mr-auto ${event.kind === "admin" ? "font-medium" : ""}`}>{event.text}</span>
            {room && <button className={`${linkButton} shrink-0`} onClick={() => openGame(room)}>К комнате</button>}
          </li>;
        })}</ol>}
    </div>
    <p className="text-xs text-muted">Хранятся последние 300 событий с момента запуска сервера.</p>
  </section>;
}
