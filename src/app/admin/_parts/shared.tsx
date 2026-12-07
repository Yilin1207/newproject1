"use client";

import type { ReactNode } from "react";
import type { adminOverview } from "@/lib/coop-server";
import { characters } from "@/lib/demo-store";
import { PREPARATION_SECONDS, STORM_SECONDS } from "@/game/model";

export type Overview = Awaited<ReturnType<typeof adminOverview>>;
export type Room = Overview["rooms"][number];
export type Solo = Overview["solos"][number];
export type Phase = Room["phase"];
export type Progress = Room["progress"] | Solo["progress"];
export type LogEvent = Overview["log"][number];
export type Result = Overview["results"][number];
export type Sample = Overview["samples"][number];
export type Body = Record<string, unknown>;
/** Runs an administrator request, shows `success(result)` and reloads the dashboard. Resolves to whether it worked. */
export type Perform = (method: "POST" | "DELETE", body: Body, success: (result: Record<string, number | undefined>) => string) => Promise<boolean>;

/** A single-player game or a two-player room, shown as one row of the games table. */
export type Row = {
  key: string; kind: "solo" | "room"; title: string; names: string[]; phase: Phase;
  created: number; idleSeconds: number; progress: Progress; done: number; fresh: boolean;
  room?: Room; solo?: Solo;
};

export const TASKS = 5;
/** A player who stopped reporting for this long has most likely lost the connection. */
export const SILENT_SECONDS = 20;
export const phaseOrder: Phase[] = ["waiting", "preparing", "storm", "finished"];
export const phases: Record<Phase, string> = { waiting: "Ожидает игрока", preparing: "Подготовка", storm: "Гроза", finished: "Завершена" };
/** Validated categorical palette (see the dataviz validator); always shown with a text label. */
export const phaseColors: Record<Phase, string> = { waiting: "#b87a10", preparing: "#3f8f65", storm: "#3b78b0", finished: "#b5487a" };
const badgeStyles: Record<Phase, string> = {
  waiting: "bg-amber-100 text-amber-900",
  preparing: "bg-emerald-100 text-emerald-900",
  storm: "bg-sky-100 text-sky-900",
  finished: "bg-rose-100 text-rose-900",
};

export const heroName = (id: string) => characters.find(c => c.id === id)?.name ?? id;
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.max(0, Math.floor(seconds % 60))).padStart(2, "0")}`;
export const time = (at: number) => new Date(at).toLocaleTimeString("ru-RU");
export const shortTime = (at: number) => new Date(at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
export function since(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} с`;
  if (s < 3600) return `${Math.floor(s / 60)} мин`;
  return `${Math.floor(s / 3600)} ч ${Math.floor((s % 3600) / 60)} мин`;
}
export const doneOf = (p: Progress) => p.delivered + Number(p.bridge) + Number(p.power !== null);
export const statusOf = (phase: Phase, p: Progress) => phase === "preparing" ? `до грозы ${clock(PREPARATION_SECONDS - p.elapsed)}`
  : phase === "storm" ? `гроза ${p.stormElapsed}/${STORM_SECONDS} с`
    : phase === "finished" ? `итог ${p.score}/3` : "ждёт второго игрока";
export const tasksText = (p: Progress) =>
  `Припасы ${p.delivered}/3 · Мост ${p.bridge ? "укреплён" : "не укреплён"} · Свет ${p.power === "shelter" ? "в общем доме" : p.power === "shop" ? "в магазине" : "не подключён"}`;

/** Joins rooms and single-player games into table rows; `firstSeen` marks rows that appeared during the last minute. */
export function toRows(overview: Overview, firstSeen: ReadonlyMap<string, number>, now: number): Row[] {
  const fresh = (key: string) => now - (firstSeen.get(key) ?? 0) < 60_000;
  const solos: Row[] = overview.solos.map(solo => ({
    key: "solo:" + solo.id, kind: "solo", title: solo.name, names: [solo.name], phase: solo.phase,
    created: solo.created, idleSeconds: solo.idleSeconds, progress: solo.progress, done: doneOf(solo.progress),
    fresh: fresh("solo:" + solo.id), solo,
  }));
  const rooms: Row[] = overview.rooms.map(room => ({
    key: "room:" + room.matchId, kind: "room", title: room.code, names: room.players.map(p => p.name), phase: room.phase,
    created: room.created, idleSeconds: room.idleSeconds, progress: room.progress, done: doneOf(room.progress),
    fresh: fresh("room:" + room.matchId), room,
  }));
  return [...solos, ...rooms];
}

export function download(name: string, content: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob(["﻿" + content], { type: type + ";charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const csv = (rows: (string | number)[][]) =>
  rows.map(row => row.map(cell => `"${String(cell).replaceAll('"', '""')}"`).join(";")).join("\r\n");
export function readPref<T>(key: string, fallback: T, valid: (value: unknown) => value is T): T {
  try {
    const value: unknown = JSON.parse(localStorage.getItem("district.admin." + key) ?? "null");
    return valid(value) ? value : fallback;
  } catch { return fallback; }
}
export function writePref(key: string, value: unknown) {
  try { localStorage.setItem("district.admin." + key, JSON.stringify(value)); } catch {}
}

export function Confirm({ text, yes, busy, onYes, onNo }: { text: string; yes: string; busy: boolean; onYes: () => void; onNo: () => void }) {
  return <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 p-3">
    <p className="mr-auto text-sm">{text}</p>
    <button className="button-primary min-h-10 px-4" disabled={busy} onClick={onYes}>{yes}</button>
    <button className="button-secondary min-h-10 px-4" disabled={busy} onClick={onNo}>Отмена</button>
  </div>;
}

export function Badge({ phase }: { phase: Phase }) {
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${badgeStyles[phase]}`}>
    <span aria-hidden className="size-2 rounded-full" style={{ background: phaseColors[phase] }} />{phases[phase]}
  </span>;
}

/** Five steps: three supplies, the bridge and the power. */
export function TaskBar({ done, label }: { done: number; label?: string }) {
  return <span className="inline-flex items-center gap-2" title={label}>
    <span className="flex gap-0.5" role="img" aria-label={`Выполнено задач: ${done} из ${TASKS}`}>
      {Array.from({ length: TASKS }, (_, i) => <span key={i} className={`h-2 w-3.5 rounded-sm ${i < done ? "bg-forest" : "bg-line"}`} />)}
    </span>
    <span className="text-xs tabular-nums text-muted">{done}/{TASKS}</span>
  </span>;
}

export function Idle({ seconds, finished }: { seconds: number; finished?: boolean }) {
  const silent = !finished && seconds >= SILENT_SECONDS;
  return <span className={`whitespace-nowrap text-sm tabular-nums ${silent ? (seconds >= 120 ? "font-semibold text-red-800" : "font-medium text-amber-800") : "text-muted"}`}>
    {silent && <span aria-hidden>⚠ </span>}{seconds < 3 ? "сейчас" : `${since(seconds)} назад`}
  </span>;
}

export function Card({ title, action, children, className = "" }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  const id = "card-" + title.replaceAll(" ", "-");
  return <section className={`card p-5 ${className}`} aria-labelledby={id}>
    <div className="mb-3 flex items-center gap-3">
      <h2 id={id} className="mr-auto font-semibold">{title}</h2>
      {action}
    </div>
    {children}
  </section>;
}

export function Chips<T extends string>({ value, options, onChange, label }: {
  value: T; options: { id: T; label: string; count?: number }[]; onChange: (value: T) => void; label: string;
}) {
  return <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
    {options.map(option => <button key={option.id} aria-pressed={value === option.id} onClick={() => onChange(option.id)}
      className={`min-h-9 rounded-full border px-3 text-sm transition-colors ${value === option.id ? "border-forest bg-forest text-white" : "border-line bg-white/65 hover:border-[#9bac92]"}`}>
      {option.label}{option.count !== undefined && <span className={`ml-1.5 tabular-nums ${value === option.id ? "text-white/75" : "text-muted"}`}>{option.count}</span>}
    </button>)}
  </div>;
}

export const linkButton = "text-sm font-medium text-forest underline-offset-4 hover:underline disabled:opacity-50";
