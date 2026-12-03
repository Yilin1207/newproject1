import { useEffect, useRef, type RefObject } from "react";
import type { CharacterId, GameState } from "@/game/model";

type Session = { id: string; token: string };
const HEARTBEAT_MS = 4000;

function send(body: object, token = "", keepalive = false) {
  return fetch("/api/solo", {
    method: "POST", keepalive,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify(body),
  });
}

/**
 * Lets the administrator dashboard see a single-player game while it is open.
 * The game never depends on the server: network failures are ignored and retried.
 * `onClosed` runs when an administrator ends the game, `onNotice` when they send the player a message.
 */
export function useSoloPresence(
  enabled: boolean, name: string, character: CharacterId, game: RefObject<GameState>,
  onClosed: () => void, onNotice: (text: string) => void,
) {
  const closed = useRef(onClosed);
  const notice = useRef(onNotice);
  useEffect(() => { closed.current = onClosed; notice.current = onNotice; }, [onClosed, onNotice]);
  useEffect(() => {
    if (!enabled) return;
    let session: Session | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const end = (current: Session) => { send({ action: "end", id: current.id }, current.token, true).catch(() => {}); };
    async function beat() {
      try {
        if (!session) {
          const response = await send({ action: "start", name, character });
          if (response.ok) {
            const created = await response.json() as Session;
            if (stopped) { end(created); return; }
            session = created;
          }
        }
        if (session) await report(session);
      } catch {}
      if (!stopped) timer = setTimeout(beat, HEARTBEAT_MS);
    }
    async function report(current: Session) {
      const g = game.current;
      const response = await send({
        action: "update", id: current.id, phase: g.phase, elapsed: g.elapsed, stormElapsed: g.stormElapsed,
        delivered: g.delivered.length, bridge: g.bridge, power: g.power, carried: g.carried,
      }, current.token);
      if (response.status === 410) { session = null; stopped = true; closed.current(); return; }
      if (response.status === 404) { session = null; return; } // the server restarted: register again
      const data = response.ok ? await response.json().catch(() => null) as { notice?: unknown } | null : null;
      if (typeof data?.notice === "string") notice.current(data.notice);
    }
    void beat();
    return () => {
      stopped = true;
      clearTimeout(timer);
      if (session) end(session);
    };
  }, [enabled, name, character, game]);
}
