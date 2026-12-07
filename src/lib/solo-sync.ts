import type { CharacterId, GameState, Vec3 } from "@/game/model";

export type SoloSnapshot = { game: GameState; position: Vec3 };
export type SoloConnection = {
  ready: boolean;
  finished: boolean;
  blocked: boolean;
  closed: boolean;
  error: string;
};
export const initialConnection: SoloConnection = {
  ready: false, finished: false, blocked: false, closed: false, error: "",
};

type StartReply = {
  id: string; token: string; revision: number; game: GameState | null; position: Vec3 | null;
};
type Options = {
  id: string;
  name: string;
  character: CharacterId;
  read: () => SoloSnapshot | null;
  restore: (game: GameState, position: Vec3 | null, started: boolean) => void;
  onNotice: (notice: string) => void;
  onStatus: (status: SoloConnection) => void;
};

async function send(body: object, token: string, keepalive = false) {
  const response = await fetch("/api/solo", {
    method: "POST", credentials: "same-origin", keepalive,
    signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw Object.assign(new Error(data?.error || "Не удалось сохранить игру."), { status: response.status });
  }
  return response.json();
}

/** Serialize updates and retry unacknowledged revisions with their original payload. */
export function connectSolo(options: Options) {
  const { id, name, character } = options;
  let token = "";
  let revision = 0;
  let stopped = false;
  let busy = false;
  let ending = false;
  let queued = false;
  let pending: ReturnType<typeof checkpoint> | null = null;
  let timer: ReturnType<typeof setTimeout>;
  let status = initialConnection;

  function publish(change: Partial<SoloConnection>) {
    status = { ...status, ...change };
    options.onStatus(status);
  }

  function checkpoint(snapshot: SoloSnapshot) {
    return { action: "update", id, revision: ++revision, ...snapshot };
  }

  async function flush() {
    if (stopped || ending || status.blocked || status.finished) return;
    if (busy) { queued = true; return; }
    clearTimeout(timer);
    busy = true;
    queued = false;
    try {
      if (!token) {
        const start: StartReply = await send({ action: "start", id, name, character }, "");
        if (stopped) return;
        if (start.id !== id || !start.token || !Number.isSafeInteger(start.revision)) {
          throw new Error("Сервер не подтвердил игровую сессию.");
        }
        token = start.token;
        revision = start.revision;
        if (start.game) options.restore(start.game, start.position, revision > 0 || start.game.phase === "finished");
        publish({ ready: true, error: "", finished: start.game?.phase === "finished" });
      } else {
        const snapshot = options.read();
        if (!pending) {
          if (!snapshot) return;
          pending = checkpoint(snapshot);
        }
        const data = await send(pending, token);
        if (stopped) return;
        const finished = pending.game.phase === "finished";
        pending = null;
        if (typeof data?.notice === "string") options.onNotice(data.notice);
        if (finished || status.error) publish({ finished, error: "" });
      }
    } catch (error) {
      if (stopped) return;
      const problem = error as Error & { status?: number };
      const blocked = [400, 401, 403, 404, 409, 410].includes(problem.status ?? 0);
      publish({
        error: blocked ? problem.message : "Связь с сервером прервана. Повторяем сохранение…",
        blocked, closed: problem.status === 410,
      });
    } finally {
      busy = false;
      if (!stopped && !status.blocked && !status.finished) {
        timer = setTimeout(flush, queued && !status.error ? 0 : 4000);
      }
    }
  }

  function latestSnapshot() {
    const snapshot = options.read();
    if (!snapshot) return { revision };
    // The predecessor lets the server distinguish our outstanding write from another tab's.
    const previous = pending && { revision: pending.revision, game: pending.game, position: pending.position };
    return { revision: revision + 1, ...snapshot, ...(previous && { previous }) };
  }

  function pageHide() {
    if (!token || stopped || ending || status.finished || status.blocked) return;
    const snapshot = latestSnapshot();
    if ("game" in snapshot) void send({ action: "update", id, ...snapshot }, token, true).catch(() => {});
  }

  void flush();
  return {
    flush, pageHide,
    async end() {
      if (status.finished || status.closed) return true;
      if (!token || status.blocked || ending) return false;
      ending = true;
      try {
        await send({ action: "end", id, ...latestSnapshot() }, token);
        stopped = true;
        return true;
      } catch (error) {
        const problem = error as Error & { status?: number };
        if (problem.status === 410) { stopped = true; return true; }
        if (problem.status === 409) { publish({ error: problem.message, blocked: true }); return false; }
        if (!stopped) publish({ error: "Не удалось закрыть игру. Попробуйте выйти ещё раз." });
        return false;
      } finally {
        ending = false;
      }
    },
    stop() { stopped = true; clearTimeout(timer); },
  };
}
