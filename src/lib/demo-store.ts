"use client";

import { useSyncExternalStore } from "react";
import { initialProfile, type CharacterId, type DemoState, type GameSettings } from "./profile-types";
export { characters } from "./profile-types";
export type { CharacterId, DemoRoom, DemoState, GameSettings, Power, Result } from "./profile-types";

const legacyKey = "nash-rayon.frontend.v1";
const settingsKey = "nash-rayon.game-settings.v1";
let state = initialProfile;
let initialized = false;
let connected = false;
let error = "";
let channel: BroadcastChannel | undefined;
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

function publish() { for (const listener of listeners) listener(); }

async function request(body?: object): Promise<DemoState> {
  const response = await fetch("/api/profile", {
    method: body ? "POST" : "GET", cache: "no-store",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || "Не удалось загрузить профиль."), { status: response.status });
  if (!body && response.headers.get("X-Guest-Created") === "1") initialized = false;
  return data;
}

async function load(checkLegacy = false) {
  if (initialized && !checkLegacy) {
    const snapshot = await request();
    if (initialized) { state = snapshot; return; }
  }
  // Serialize the first cookie handshake across tabs before importing this browser's old data.
  const bootstrap = async () => {
    await request();
    let profile: string | null = null;
    let settings: string | null = null;
    try { profile = localStorage.getItem(legacyKey); settings = localStorage.getItem(settingsKey); } catch {}
    const decode = (raw: string | null) => {
      if (!raw) return null;
      try { return JSON.parse(raw); } catch { return null; }
    };
    state = await request({ action: "initialize", profile: decode(profile), settings: decode(settings) });
    initialized = true;
    // Only remove a valid snapshot after the import transaction was acknowledged.
    try {
      if (profile && decode(profile) && localStorage.getItem(legacyKey) === profile) localStorage.removeItem(legacyKey);
      if (settings && decode(settings) && localStorage.getItem(settingsKey) === settings) localStorage.removeItem(settingsKey);
    } catch {}
  };
  if (navigator.locks) await navigator.locks.request("district-guest-profile", bootstrap);
  else await bootstrap();
}

function perform(work: () => Promise<void>) {
  const next = queue.then(async () => {
    try {
      await work();
      error = "";
      return true;
    } catch (problem) {
      error = problem instanceof Error && !["TypeError", "SyntaxError"].includes(problem.name)
        ? problem.message : "Нет связи с сервером. Проверьте соединение и повторите действие.";
      if ((problem as { status?: number })?.status === 401) initialized = false;
      return false;
    } finally { publish(); }
  });
  queue = next;
  return next;
}

export function refreshProfile() { return perform(load); }

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!connected && typeof window !== "undefined") {
    connected = true;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel("district-profile");
        channel.onmessage = () => { void refreshProfile(); };
      } catch { /* Focus refresh still works when the browser blocks cross-tab messaging. */ }
    }
    window.addEventListener("storage", event => {
      if (event.newValue && (event.key === legacyKey || event.key === settingsKey)) void perform(() => load(true));
    });
    window.addEventListener("focus", () => { void refreshProfile(); });
    window.addEventListener("online", () => { void refreshProfile(); });
    void refreshProfile();
  }
  return () => { listeners.delete(listener); };
}

export function useDemo() { return useSyncExternalStore(subscribe, () => state, () => initialProfile); }
export function useDemoReady() { return useSyncExternalStore(subscribe, () => initialized, () => false); }
export function useProfileError() { return useSyncExternalStore(subscribe, () => error, () => ""); }

function mutate(body: object) {
  return perform(async () => {
    if (!initialized) await load();
    state = await request(body);
    channel?.postMessage("changed");
  });
}

type Preferences = Pick<DemoState, "name" | "character" | "notifications" | "reducedMotion">;
export function saveProfile(values: Partial<Preferences>) { return mutate({ action: "preferences", values }); }
export function saveGameSettings(values: Partial<GameSettings>) { return mutate({ action: "preferences", values }); }
export function selectCharacter(character: CharacterId) { return saveProfile({ character }); }
export function createRoom() { return mutate({ action: "createRoom" }); }
export function clearHistory() { return mutate({ action: "clearHistory" }); }
function updateRoom(action: string, values?: object) {
  return mutate({ action, code: state.room?.code, matchId: state.room?.matchId, ...values });
}
export function leaveRoom() { return updateRoom("leaveRoom"); }
export function resetRoom() { return updateRoom("reset"); }
export function setRoomReady(ready: boolean) { return updateRoom("ready", { ready }); }
export async function startRoom(): Promise<string> {
  if (!await updateRoom("start") || !state.room?.matchId) throw new Error(error || "Не удалось начать игру.");
  return state.room.matchId;
}
