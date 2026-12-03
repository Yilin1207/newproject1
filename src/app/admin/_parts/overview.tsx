"use client";

import { useState, type PointerEvent } from "react";
import {
  Badge, Card, linkButton, phaseColors, phaseOrder, phases, shortTime, since, SILENT_SECONDS, time,
  type Overview, type Row, type Sample,
} from "./shared";

type Props = { overview: Overview; rows: Row[]; now: number; openGame: (row: Row) => void; goTab: (tab: "log" | "results" | "games") => void };

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return <div className="card px-4 py-3">
    <p className="eyebrow">{label}</p>
    <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
    {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
  </div>;
}

const W = 600, H = 160;
/** Players online over the last hour; hover shows the exact sample. */
function OnlineChart({ samples, now }: { samples: Sample[]; now: number }) {
  const [hover, setHover] = useState<number | null>(null);
  if (samples.length < 2) return <p className="py-10 text-center text-sm text-muted">График появится, когда наберётся немного данных (примерно через минуту).</p>;
  const start = samples[0].at;
  const end = Math.max(now, samples.at(-1)!.at);
  const top = Math.max(2, ...samples.map(s => s.players));
  const max = top <= 5 ? top + 1 : Math.ceil(top * 1.15);
  const x = (at: number) => ((at - start) / Math.max(1, end - start)) * W;
  const y = (players: number) => H - (players / max) * (H - 8);
  const line = samples.map(s => `${x(s.at).toFixed(1)},${y(s.players).toFixed(1)}`).join(" ");
  const area = `0,${H} ${line} ${x(samples.at(-1)!.at).toFixed(1)},${H}`;
  const point = hover === null ? null : samples[hover];
  function move(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const at = start + ((event.clientX - box.left) / box.width) * (end - start);
    let best = 0;
    samples.forEach((s, i) => { if (Math.abs(s.at - at) < Math.abs(samples[best].at - at)) best = i; });
    setHover(best);
  }
  return <figure>
    <div className="flex gap-2">
      <div className="flex w-6 flex-col justify-between pb-1 text-right text-[11px] tabular-nums text-muted" aria-hidden>
        <span>{max}</span><span>{Math.round(max / 2)}</span><span>0</span>
      </div>
      <div className="relative min-w-0 flex-1 touch-none" onPointerMove={move} onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-40 w-full" role="img"
          aria-label={`Игроков онлайн: сейчас ${samples.at(-1)!.players}, максимум за период ${top}`}>
          {[0, 0.5, 1].map(f => <line key={f} x1="0" x2={W} y1={H - f * (H - 8)} y2={H - f * (H - 8)} stroke="#e0e4d8" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
          <polygon points={area} fill="#2e5945" opacity="0.1" />
          <polyline points={line} fill="none" stroke="#2e5945" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {point && <line x1={x(point.at)} x2={x(point.at)} y1="0" y2={H} stroke="#667262" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
        </svg>
        {point && <>
          <span className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper bg-forest"
            style={{ left: `${(x(point.at) / W) * 100}%`, top: `${(y(point.players) / H) * 100}%` }} />
          <div className="pointer-events-none absolute top-0 z-10 rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-md"
            style={x(point.at) > W * 0.6 ? { right: `${100 - (x(point.at) / W) * 100 + 2}%` } : { left: `${(x(point.at) / W) * 100 + 2}%` }}>
            <p className="font-semibold tabular-nums">{time(point.at)}</p>
            <p className="mt-1 whitespace-nowrap">Игроков онлайн: <b className="tabular-nums">{point.players}</b></p>
            <p className="whitespace-nowrap text-muted">комнат {point.rooms} · одиночных {point.solos}</p>
          </div>
        </>}
      </div>
    </div>
    <figcaption className="mt-1 flex justify-between pl-8 text-[11px] tabular-nums text-muted">
      <span>{shortTime(start)}</span><span>сейчас</span>
    </figcaption>
  </figure>;
}

function PhaseBar({ rows }: { rows: Row[] }) {
  const counts = phaseOrder.map(phase => ({ phase, count: rows.filter(r => r.phase === phase).length }));
  const total = rows.length;
  return <div>
    {total === 0 ? <div className="h-3 rounded bg-line" /> : <div className="flex h-3 gap-0.5" role="img"
      aria-label={counts.map(c => `${phases[c.phase]}: ${c.count}`).join(", ")}>
      {counts.filter(c => c.count).map(c => <span key={c.phase} title={`${phases[c.phase]}: ${c.count}`}
        className="first:rounded-l last:rounded-r" style={{ width: `${(c.count / total) * 100}%`, background: phaseColors[c.phase] }} />)}
    </div>}
    <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
      {counts.map(c => <li key={c.phase} className="flex items-center gap-2">
        <span aria-hidden className="size-2.5 rounded-sm" style={{ background: phaseColors[c.phase] }} />
        <span className="mr-auto">{phases[c.phase]}</span><b className="tabular-nums">{c.count}</b>
      </li>)}
    </ul>
  </div>;
}

/** Games an administrator should look at: lost connection, long waits and finished rooms that are still open. */
function attentionOf(rows: Row[], now: number) {
  const items: { row: Row; text: string; level: "warn" | "info" }[] = [];
  for (const row of rows) {
    const name = row.kind === "room" ? `Комната ${row.title}` : `Игра ${row.title}`;
    if (row.phase !== "finished" && row.idleSeconds >= SILENT_SECONDS) items.push({ row, level: "warn", text: `${name}: нет связи ${since(row.idleSeconds)}` });
    else if (row.phase === "waiting" && now - row.created > 180_000) items.push({ row, level: "info", text: `${name} ждёт второго игрока ${since((now - row.created) / 1000)}` });
    else if (row.kind === "room" && row.phase === "finished") items.push({ row, level: "info", text: `${name}: партия завершена, комнату можно закрыть` });
  }
  return items.sort((a, b) => Number(b.level === "warn") - Number(a.level === "warn"));
}

export function OverviewTab({ overview, rows, now, openGame, goTab }: Props) {
  const { stats, samples, results, log } = overview;
  const attention = attentionOf(rows, now);
  return <div className="grid gap-5">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      <Stat label="Игроки онлайн" value={stats.players} hint={stats.peak ? `пик ${stats.peak} в ${shortTime(stats.peakAt)}` : "пока никого"} />
      <Stat label="Одиночные игры" value={stats.solo} hint={`всего начато: ${stats.totalSolo}`} />
      <Stat label="Сетевые комнаты" value={stats.rooms} hint={`всего создано: ${stats.totalRooms}`} />
      <Stat label="Сыграно партий" value={results.length} hint={stats.averageScore === null ? "результатов пока нет" : `средний итог ${stats.averageScore.toFixed(1)} из 3`} />
      <Stat label="Сервер работает" value={since((now - stats.since) / 1000)} hint={`с ${time(stats.since)}`} />
    </div>

    <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card title="Игроки онлайн за последний час"><OnlineChart samples={samples} now={now} /></Card>
      <Card title="Игры по этапам" action={<button className={linkButton} onClick={() => goTab("games")}>Все игры →</button>}>
        <PhaseBar rows={rows} />
      </Card>
    </div>

    <Card title={`Требует внимания${attention.length ? ` · ${attention.length}` : ""}`}>
      {attention.length === 0 ? <p className="text-sm text-muted">Всё спокойно: все игроки на связи, зависших комнат нет.</p>
        : <ul className="grid gap-2">{attention.slice(0, 8).map(item => <li key={item.row.key}
          className={`flex flex-wrap items-center gap-3 rounded-xl px-3 py-2 text-sm ${item.level === "warn" ? "bg-amber-50" : "bg-stone-50"}`}>
          <span aria-hidden>{item.level === "warn" ? "⚠" : "ℹ"}</span>
          <span className="mr-auto">{item.text}</span>
          <Badge phase={item.row.phase} />
          <button className={linkButton} onClick={() => openGame(item.row)}>Открыть</button>
        </li>)}</ul>}
    </Card>

    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="Последние события" action={<button className={linkButton} onClick={() => goTab("log")}>Весь журнал →</button>}>
        {log.length === 0 ? <p className="text-sm text-muted">Пока ничего не произошло.</p>
          : <ol className="text-sm">{log.slice(0, 6).map((event, i) => <li key={event.at + ":" + i} className="flex gap-3 border-t border-line py-2 first:border-t-0">
            <time className="shrink-0 text-xs leading-5 text-muted tabular-nums">{time(event.at)}</time>
            <span className={event.kind === "admin" ? "font-medium" : ""}>{event.text}</span>
          </li>)}</ol>}
      </Card>
      <Card title="Последние результаты" action={<button className={linkButton} onClick={() => goTab("results")}>Все результаты →</button>}>
        {results.length === 0 ? <p className="text-sm text-muted">Ещё ни одна партия не закончилась.</p>
          : <ol className="text-sm">{results.slice(0, 6).map((result, i) => <li key={result.at + ":" + i} className="flex items-center gap-3 border-t border-line py-2 first:border-t-0">
            <time className="shrink-0 text-xs text-muted tabular-nums">{shortTime(result.at)}</time>
            <span className="mr-auto truncate">{result.names.join(" и ")}<span className="text-muted"> · {result.mode === "coop" ? `комната ${result.label}` : "одиночная"}</span></span>
            <b className="tabular-nums">{result.score}/3</b>
          </li>)}</ol>}
      </Card>
    </div>
  </div>;
}
