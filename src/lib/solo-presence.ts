import { useCallback, useEffect, useRef, useState } from "react";
import type { CharacterId, GameState, Vec3 } from "@/game/model";
import { connectSolo, initialConnection, type SoloSnapshot } from "./solo-sync";

export function useSoloPresence(
  id: string | undefined, name: string, character: CharacterId,
  read: () => SoloSnapshot | null,
  restore: (game: GameState, position: Vec3 | null, started: boolean) => void,
  onNotice: (text: string) => void,
) {
  const [status, setStatus] = useState(initialConnection);
  const controller = useRef<ReturnType<typeof connectSolo> | null>(null);
  const callbacks = useRef({ read, restore, onNotice, name, character });
  useEffect(() => { callbacks.current = { read, restore, onNotice, name, character }; }, [read, restore, onNotice, name, character]);
  useEffect(() => {
    if (!id) return;
    const sync = connectSolo({
      id, name: callbacks.current.name, character: callbacks.current.character,
      read: () => callbacks.current.read(),
      restore: (game, position, started) => callbacks.current.restore(game, position, started),
      onNotice: text => callbacks.current.onNotice(text),
      onStatus: setStatus,
    });
    controller.current = sync;
    const hidden = () => { if (document.hidden) void sync.flush(); };
    const resume = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", sync.pageHide);
    window.addEventListener("pageshow", resume);
    window.addEventListener("online", sync.flush);
    return () => {
      controller.current = null;
      sync.pageHide();
      sync.stop();
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", sync.pageHide);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", sync.flush);
    };
  }, [id]);

  const flush = useCallback(() => { void controller.current?.flush(); }, []);
  const end = useCallback(async () => controller.current?.end() ?? false, []);
  return { ...status, flush, end };
}
