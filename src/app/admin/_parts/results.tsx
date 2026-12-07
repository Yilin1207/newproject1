"use client";

import { useState } from "react";
import { Card, Chips, csv, download, linkButton, readPref, since, time, writePref, type Result } from "./shared";

type Mode = "all" | "solo" | "coop";
type Order = "new" | "old" | "best" | "worst" | "fast" | "slow";
const orders: Record<Order, { label: string; compare: (a: Result, b: Result) => number }> = {
  new: { label: "Сначала новые", compare: (a, b) => b.at - a.at },
  old: { label: "Сначала старые", compare: (a, b) => a.at - b.at },
  best: { label: "Лучший итог", compare: (a, b) => b.score - a.score || b.at - a.at },
  worst: { label: "Худший итог", compare: (a, b) => a.score - b.score || b.at - a.at },
  fast: { label: "Самые быстрые", compare: (a, b) => a.seconds - b.seconds },
  slow: { label: "Самые долгие", compare: (a, b) => b.seconds - a.seconds },
};
const isOrder = (value: unknown): value is Order => typeof value === "string" && value in orders;
const scoreText = ["Гроза застала врасплох", "Справились частично", "Почти готовы", "Район готов к грозе"];

function Score({ score }: { score: number }) {
  return <span className="inline-flex items-center gap-1.5" title={scoreText[score]}>
    <span className="flex gap-0.5" aria-hidden>{[0, 1, 2].map(i => <span key={i} className={`size-2.5 rounded-full ${i < score ? "bg-forest" : "bg-line"}`} />)}</span>
    <b className="tabular-nums">{score}/3</b>
  </span>;
}

export function ResultsTab({ results }: { results: Result[] }) {
  const [mode, setMode] = useState<Mode>("all");
  const [order, setOrderState] = useState<Order>(() => readPref("resultsOrder", "new", isOrder));
  const setOrder = (value: Order) => { setOrderState(value); writePref("resultsOrder", value); };

  const list = results.filter(r => mode === "all" || r.mode === mode).sort(orders[order].compare);
  const count = (score: number) => list.filter(r => r.score === score).length;
  const most = Math.max(1, ...[0, 1, 2, 3].map(count));
  const average = list.length ? list.reduce((sum, r) => sum + r.score, 0) / list.length : 0;
  const perfect = list.length ? Math.round((count(3) / list.length) * 100) : 0;
  const medianSeconds = list.length ? [...list].sort((a, b) => a.seconds - b.seconds)[Math.floor(list.length / 2)].seconds : 0;

  function exportList() {
    download("результаты.csv", csv([
      ["Время", "Режим", "Комната", "Игроки", "Итог", "Длительность, с"],
      ...list.map(r => [time(r.at), r.mode === "coop" ? "Вдвоём" : "Одиночная", r.mode === "coop" ? r.label : "", r.names.join(", "), r.score, r.seconds]),
    ]));
  }

  if (!results.length) return <p className="card p-8 text-center text-muted">Ещё ни одна партия не закончилась. Результаты появятся здесь, как только пройдёт первая гроза.</p>;
  return <div className="grid gap-5">
    <div className="flex flex-wrap items-center gap-3">
      <Chips label="Режим" value={mode} onChange={setMode} options={[
        { id: "all", label: "Все", count: results.length },
        { id: "solo", label: "Одиночные", count: results.filter(r => r.mode === "solo").length },
        { id: "coop", label: "Вдвоём", count: results.filter(r => r.mode === "coop").length },
      ]} />
      <select className="field ml-auto min-h-10 w-auto py-2" aria-label="Сортировка результатов" value={order} onChange={e => setOrder(e.target.value as Order)}>
        {Object.entries(orders).map(([id, o]) => <option key={id} value={id}>{o.label}</option>)}
      </select>
      <button className={linkButton} onClick={exportList} disabled={!list.length}>Скачать CSV</button>
    </div>

    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <div className="grid grid-cols-2 content-start gap-3">
        {[
          ["Партий", String(list.length)],
          ["Средний итог", list.length ? `${average.toFixed(1)} / 3` : "—"],
          ["Идеально (3/3)", `${perfect}%`],
          ["Обычно длится", list.length ? since(medianSeconds) : "—"],
        ].map(([label, value]) => <div key={label} className="card px-4 py-3">
          <p className="eyebrow">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
        </div>)}
      </div>
      <Card title="Как заканчиваются партии">
        <ul className="grid gap-2" aria-label="Распределение итогов">
          {[3, 2, 1, 0].map(score => <li key={score} className="grid grid-cols-[3rem_minmax(0,1fr)_2.5rem] items-center gap-3 text-sm" title={scoreText[score]}>
            <span className="tabular-nums text-muted">{score}/3</span>
            <span className="h-4 rounded-r bg-stone-100"><span className="block h-4 rounded-r bg-forest" style={{ width: `${(count(score) / most) * 100}%` }} /></span>
            <b className="text-right tabular-nums">{count(score)}</b>
          </li>)}
        </ul>
        <p className="mt-3 text-xs text-muted">Показаны последние 100 завершённых партий из PostgreSQL.</p>
      </Card>
    </div>

    <div className="card overflow-hidden">
      {list.length === 0 ? <p className="p-8 text-center text-muted">В этом режиме партий пока нет.</p>
        : <table className="w-full text-sm">
          <thead className="border-b border-line bg-stone-50/70 text-left text-xs tracking-wide text-muted uppercase">
            <tr><th className="px-4 py-2 font-semibold">Время</th><th className="px-4 py-2 font-semibold">Игроки</th><th className="px-4 py-2 font-semibold">Итог</th><th className="hidden px-4 py-2 font-semibold sm:table-cell">Длилась</th></tr>
          </thead>
          <tbody>{list.map((r, i) => <tr key={r.at + ":" + i} className="border-b border-line last:border-b-0">
            <td className="px-4 py-2 tabular-nums text-muted">{time(r.at)}</td>
            <td className="px-4 py-2">{r.names.join(" и ")}<span className="block text-xs text-muted">{r.mode === "coop" ? `вдвоём · комната ${r.label}` : "одиночная"}</span></td>
            <td className="px-4 py-2"><Score score={r.score} /></td>
            <td className="hidden px-4 py-2 tabular-nums text-muted sm:table-cell">{since(r.seconds)}</td>
          </tr>)}</tbody>
        </table>}
    </div>
  </div>;
}
