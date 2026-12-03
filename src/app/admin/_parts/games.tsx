"use client";

import { useState, type RefObject } from "react";
import {
  Badge, Chips, Confirm, csv, download, heroName, Idle, linkButton, phaseOrder, phases, since, SILENT_SECONDS, statusOf, TaskBar, tasksText, time,
  type Perform, type Phase, type Row,
} from "./shared";

export type SortKey = "created" | "activity" | "progress" | "phase" | "title" | "players";
export type GamesView = { query: string; kind: "all" | "solo" | "room"; phase: "all" | Phase; sort: SortKey; dir: "asc" | "desc"; silentOnly: boolean };
export const defaultView: GamesView = { query: "", kind: "all", phase: "all", sort: "created", dir: "desc", silentOnly: false };
export const sortKeys: SortKey[] = ["created", "activity", "progress", "phase", "title", "players"];

const firstDir: Record<SortKey, "asc" | "desc"> = { created: "desc", activity: "asc", progress: "desc", phase: "asc", title: "asc", players: "desc" };
const sortOptions: { value: `${SortKey}-${"asc" | "desc"}`; label: string }[] = [
  { value: "created-desc", label: "Сначала новые" },
  { value: "created-asc", label: "Сначала старые" },
  { value: "activity-asc", label: "Недавно активные" },
  { value: "activity-desc", label: "Дольше всех без связи" },
  { value: "progress-desc", label: "Больше выполнено задач" },
  { value: "progress-asc", label: "Меньше выполнено задач" },
  { value: "phase-asc", label: "По этапу партии" },
  { value: "title-asc", label: "По имени или коду (А→Я)" },
  { value: "title-desc", label: "По имени или коду (Я→А)" },
  { value: "players-desc", label: "Больше игроков" },
];
const compare: Record<SortKey, (a: Row, b: Row) => number> = {
  created: (a, b) => a.created - b.created,
  activity: (a, b) => a.idleSeconds - b.idleSeconds,
  progress: (a, b) => a.done - b.done,
  phase: (a, b) => phaseOrder.indexOf(a.phase) - phaseOrder.indexOf(b.phase),
  title: (a, b) => a.title.localeCompare(b.title, "ru"),
  players: (a, b) => a.names.length - b.names.length,
};

type Props = {
  rows: Row[]; now: number; busy: boolean; perform: Perform; notify: (text: string) => void;
  view: GamesView; setView: (update: (view: GamesView) => GamesView) => void;
  expanded: string | null; setExpanded: (key: string | null) => void;
  searchRef: RefObject<HTMLInputElement | null>;
};

export function GamesTab({ rows, now, busy, perform, notify, view, setView, expanded, setExpanded, searchRef }: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmBulk, setConfirmBulk] = useState(false);
  const patch = (change: Partial<GamesView>) => setView(v => ({ ...v, ...change }));

  const byKind = rows.filter(r => view.kind === "all" || r.kind === view.kind);
  const text = view.query.trim().toLowerCase();
  const sign = view.dir === "asc" ? 1 : -1;
  const visible = byKind
      .filter(r => view.phase === "all" || r.phase === view.phase)
      .filter(r => !view.silentOnly || (r.phase !== "finished" && r.idleSeconds >= SILENT_SECONDS))
      .filter(r => !text || r.title.toLowerCase().includes(text) || r.names.some(n => n.toLowerCase().includes(text)))
      .sort((a, b) => sign * compare[view.sort](a, b) || b.created - a.created);
  const chosen = rows.filter(r => selected.has(r.key));
  const allChosen = visible.length > 0 && visible.every(r => selected.has(r.key));
  const filtered = view.query || view.kind !== "all" || view.phase !== "all" || view.silentOnly;

  function sortBy(key: SortKey) {
    patch(view.sort === key ? { dir: view.dir === "asc" ? "desc" : "asc" } : { sort: key, dir: firstDir[key] });
  }
  function toggle(key: string) {
    setSelected(current => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }
  function toggleAll() {
    setSelected(current => {
      const next = new Set(current);
      for (const r of visible) if (allChosen) next.delete(r.key); else next.add(r.key);
      return next;
    });
  }
  async function closeChosen() {
    const ok = await perform("POST", {
      action: "close-many",
      rooms: chosen.filter(r => r.room).map(r => ({ code: r.room!.code, matchId: r.room!.matchId })),
      solos: chosen.filter(r => r.solo).map(r => r.solo!.id),
    }, result => `Завершено игр: ${result.closed ?? 0}.`);
    if (ok) setSelected(new Set());
    setConfirmBulk(false);
  }
  function exportRows(list: Row[]) {
    download(`игры-${new Date().toISOString().slice(0, 16).replace(":", "-")}.csv`, csv([
      ["Тип", "Код или имя", "Игроки", "Этап", "Статус", "Задачи", "Создана", "Последняя активность, с"],
      ...list.map(r => [r.kind === "room" ? "Комната" : "Одиночная", r.title, r.names.join(", "), phases[r.phase], statusOf(r.phase, r.progress), r.done, time(r.created), r.idleSeconds]),
    ]));
  }

  const head = (key: SortKey, label: string, className = "") => <button
    className={`inline-flex items-center gap-1 text-left text-xs font-semibold tracking-wide text-muted uppercase hover:text-ink ${view.sort === key ? "text-ink" : ""} ${className}`}
    aria-label={`Сортировать: ${label}`} onClick={() => sortBy(key)}>
    {label}<span aria-hidden className="w-3">{view.sort === key ? (view.dir === "asc" ? "↑" : "↓") : ""}</span>
  </button>;

  return <section aria-labelledby="games-title" className="grid gap-4">
    <h2 id="games-title" className="sr-only">Игры</h2>
    <div className="card grid gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <input ref={searchRef} className="field min-h-10 flex-1 py-2 sm:max-w-80" type="search" placeholder="Код комнаты или имя игрока  ( / )"
          aria-label="Поиск игры" value={view.query} onChange={e => patch({ query: e.target.value })} />
        <Chips label="Тип игры" value={view.kind} onChange={kind => patch({ kind })} options={[
          { id: "all", label: "Все", count: rows.length },
          { id: "solo", label: "Одиночные", count: rows.filter(r => r.kind === "solo").length },
          { id: "room", label: "Комнаты", count: rows.filter(r => r.kind === "room").length },
        ]} />
        <label className="ml-auto flex items-center gap-2 text-sm">
          <span className="text-muted">Сортировка</span>
          <select className="field min-h-10 w-auto py-2" aria-label="Сортировка" value={`${view.sort}-${view.dir}`}
            onChange={e => { const [sort, dir] = e.target.value.split("-") as [SortKey, "asc" | "desc"]; patch({ sort, dir }); }}>
            {sortOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            {!sortOptions.some(o => o.value === `${view.sort}-${view.dir}`) && <option value={`${view.sort}-${view.dir}`}>Своя сортировка</option>}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Chips label="Этап партии" value={view.phase} onChange={phase => patch({ phase })} options={[
          { id: "all", label: "Все этапы" },
          ...phaseOrder.map(p => ({ id: p, label: phases[p], count: byKind.filter(r => r.phase === p).length })),
        ]} />
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={view.silentOnly} onChange={e => patch({ silentOnly: e.target.checked })} /> Только без связи
        </label>
        {filtered && <button className={`${linkButton} ml-auto`} onClick={() => setView(v => ({ ...v, query: "", kind: "all", phase: "all", silentOnly: false }))}>Сбросить фильтры</button>}
      </div>
    </div>

    {rows.length === 0 ? <p className="card p-8 text-center text-muted">Сейчас никто не играет. Новые игры появятся здесь автоматически.</p>
      : <div className="card overflow-hidden">
        <div className="hidden grid-cols-[28px_minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,.8fr)_32px] items-center gap-3 border-b border-line bg-stone-50/70 px-4 py-2 md:grid">
          <input type="checkbox" aria-label="Выбрать все показанные игры" checked={allChosen} onChange={toggleAll} />
          {head("title", "Игра")}{head("phase", "Этап")}{head("progress", "Задачи")}{head("activity", "Связь")}{head("created", "Длится")}
          <span />
        </div>
        {visible.length === 0 ? <p className="p-8 text-center text-muted">Ничего не найдено. <button className={linkButton}
          onClick={() => setView(v => ({ ...v, query: "", kind: "all", phase: "all", silentOnly: false }))}>Сбросить фильтры</button></p>
          : <ul>{visible.map(row => <GameRow key={row.key} row={row} now={now} busy={busy} perform={perform} notify={notify}
            checked={selected.has(row.key)} onCheck={() => toggle(row.key)}
            open={expanded === row.key} onOpen={() => setExpanded(expanded === row.key ? null : row.key)} />)}</ul>}
        <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-2 text-sm text-muted">
          <span className="mr-auto">Показано {visible.length} из {rows.length}</span>
          <button className={linkButton} disabled={!visible.length} onClick={() => exportRows(visible)}>Скачать CSV</button>
        </div>
      </div>}

    {chosen.length > 0 && <div className="sticky bottom-4 z-20 rounded-2xl border border-forest/30 bg-paper p-3 shadow-lg" role="region" aria-label="Действия с выбранными">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto px-2 text-sm font-semibold">Выбрано: {chosen.length}</span>
        <button className="button-secondary min-h-10 px-4" onClick={() => exportRows(chosen)}>Скачать CSV</button>
        <button className="button-secondary min-h-10 px-4" onClick={() => setSelected(new Set())}>Снять выделение</button>
        <button className="button-primary min-h-10 px-4" disabled={busy} onClick={() => setConfirmBulk(true)}>Завершить выбранные</button>
      </div>
      {confirmBulk && <Confirm busy={busy} yes={`Да, завершить ${chosen.length}`} text="Выбранные игры закончатся для всех участников."
        onNo={() => setConfirmBulk(false)} onYes={closeChosen} />}
    </div>}
  </section>;
}

function GameRow({ row, now, busy, perform, notify, checked, onCheck, open, onOpen }: {
  row: Row; now: number; busy: boolean; perform: Perform; notify: (text: string) => void;
  checked: boolean; onCheck: () => void; open: boolean; onOpen: () => void;
}) {
  const label = row.kind === "room" ? `комнату ${row.title}` : `игру ${row.title}`;
  return <li className={`border-b border-line last:border-b-0 ${open ? "bg-white/70" : ""} ${checked ? "bg-emerald-50/60" : ""}`}>
    <div className="grid grid-cols-[28px_minmax(0,1fr)_32px] items-center gap-x-3 gap-y-2 px-4 py-3 md:grid-cols-[28px_minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,.8fr)_32px]">
      <input type="checkbox" aria-label={`Выбрать ${label}`} checked={checked} onChange={onCheck} />
      <button className="min-w-0 text-left" onClick={onOpen} aria-expanded={open}>
        <span className="flex flex-wrap items-center gap-2">
          <strong className={row.kind === "room" ? "font-mono tracking-widest" : ""}>{row.title}</strong>
          <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[11px] text-muted">{row.kind === "room" ? `вдвоём · ${row.names.length}/2` : "одиночная"}</span>
          {row.fresh && <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-[11px] font-semibold text-white">новая</span>}
        </span>
        {row.kind === "room" && <span className="block truncate text-xs text-muted">{row.names.join(", ") || "без игроков"}</span>}
        {row.solo && <span className="block truncate text-xs text-muted">герой: {heroName(row.solo.character)}</span>}
      </button>
      <button aria-label={open ? `Свернуть ${label}` : `Подробнее про ${label}`} aria-expanded={open} onClick={onOpen}
        className="grid size-8 place-items-center rounded-lg text-muted hover:bg-stone-100 md:order-last">
        <span aria-hidden className={`transition-transform ${open ? "rotate-180" : ""}`}>▾</span>
      </button>
      <div className="col-span-3 flex flex-wrap items-center gap-x-4 gap-y-2 md:contents">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Badge phase={row.phase} /><span className="text-xs tabular-nums text-muted">{statusOf(row.phase, row.progress)}</span>
        </span>
        <TaskBar done={row.done} label={tasksText(row.progress)} />
        <span><span className="text-xs text-muted md:hidden">связь: </span><Idle seconds={row.idleSeconds} finished={row.phase === "finished"} /></span>
        <span className="text-sm tabular-nums text-muted"><span className="text-xs md:hidden">длится: </span>{since((now - row.created) / 1000)}</span>
      </div>
    </div>
    {open && <GameDetails row={row} busy={busy} perform={perform} notify={notify} />}
  </li>;
}

function GameDetails({ row, busy, perform, notify }: { row: Row; busy: boolean; perform: Perform; notify: (text: string) => void }) {
  const [confirm, setConfirm] = useState("");
  const [text, setText] = useState("");
  const { room, solo } = row;
  const target = room ? { code: room.code, matchId: room.matchId } : { id: solo!.id };
  async function send() {
    if (await perform("POST", { action: "message", text, ...target }, () => room ? `Сообщение отправлено в комнату ${room.code}.` : `Сообщение отправлено игроку ${solo!.name}.`)) setText("");
  }
  const ask = (id: string) => setConfirm(confirm === id ? "" : id);
  const act: Perform = (method, body, success) => perform(method, body, success).finally(() => setConfirm(""));
  return <div className="grid gap-4 border-t border-line px-4 pt-3 pb-4 md:pl-14">
    <div className="grid gap-1 text-sm">
      <p>{tasksText(row.progress)}</p>
      {room && room.phase !== "waiting" && <p className="italic text-muted">«{room.progress.lastMessage}»</p>}
      {solo?.carried && <p>Несёт: {solo.carried.toLowerCase()}</p>}
      <p className="text-xs text-muted">Создана в {time(row.created)}</p>
    </div>

    {room && <div>
      <p className="text-sm font-semibold">Игроки ({room.players.length}/2)</p>
      <ul className="mt-1">{room.players.map(player => <li key={player.id} className="border-t border-line py-2 first:border-t-0">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{player.name}</span>
          <span className="text-muted">· герой: {heroName(player.character)}{player.carried ? ` · несёт: ${player.carried.toLowerCase()}` : ""} · в комнате с {time(player.joined)}</span>
          <button className="ml-auto text-sm text-red-800 underline disabled:opacity-50" disabled={busy}
            aria-label={`Исключить ${player.name}`} onClick={() => ask("kick:" + player.id)}>Исключить</button>
        </div>
        {confirm === "kick:" + player.id && <Confirm busy={busy} yes="Да, исключить"
          text={room.players.length > 1 && room.phase !== "finished" ? "Игрок выйдет из партии, а место освободится для другого по тому же коду." : "Игрок выйдет из партии, комната закроется."}
          onNo={() => setConfirm("")}
          onYes={() => act("POST", { action: "kick", code: room.code, matchId: room.matchId, playerId: player.id }, () => `${player.name} исключён(а) из комнаты ${room.code}.`)} />}
      </li>)}</ul>
    </div>}

    {row.phase !== "finished" && (room ? room.players.length > 0 : true) && <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void send(); }}>
      <label className="sr-only" htmlFor={"msg-" + row.key}>Сообщение {room ? "в комнату" : "игроку"}</label>
      <input id={"msg-" + row.key} className="field min-h-10 flex-1 py-2" maxLength={140} placeholder={room ? "Сообщение игрокам в комнате…" : "Личное сообщение игроку…"}
        value={text} onChange={e => setText(e.target.value)} />
      <button className="button-secondary min-h-10 px-4" disabled={busy || !text.trim()}>Отправить</button>
    </form>}

    <div className="flex flex-wrap gap-2">
      {room && <button className="button-secondary min-h-10 px-4" disabled={busy}
        onClick={() => navigator.clipboard?.writeText(room.code).then(() => notify(`Код ${room.code} скопирован.`), () => {})}>Скопировать код</button>}
      {room?.phase === "preparing" && <button className="button-secondary min-h-10 px-4" disabled={busy} onClick={() => ask("storm")}>Начать грозу</button>}
      {room && <button className="button-secondary min-h-10 px-4" disabled={busy} onClick={() => ask("close")}>Закрыть комнату</button>}
      {solo && <button className="button-secondary min-h-10 px-4" disabled={busy} onClick={() => ask("end")}>Завершить игру</button>}
    </div>
    {room && confirm === "storm" && <Confirm busy={busy} yes="Да, начать" text="Подготовка закончится сразу, и игроки увидят итог через 18 секунд."
      onNo={() => setConfirm("")}
      onYes={() => act("POST", { action: "storm", code: room.code, matchId: room.matchId }, () => `В комнате ${room.code} началась гроза.`)} />}
    {room && confirm === "close" && <Confirm busy={busy} yes="Да, закрыть" text="Игра завершится для обоих участников. Закрыть комнату?"
      onNo={() => setConfirm("")}
      onYes={() => act("DELETE", { code: room.code, matchId: room.matchId }, () => `Комната ${room.code} закрыта.`)} />}
    {solo && confirm === "end" && <Confirm busy={busy} yes="Да, завершить" text={`Игра ${solo.name} остановится, и игрок увидит сообщение администратора.`}
      onNo={() => setConfirm("")}
      onYes={() => act("POST", { action: "end-solo", id: solo.id }, () => `Одиночная игра ${solo.name} завершена.`)} />}
  </div>;
}
