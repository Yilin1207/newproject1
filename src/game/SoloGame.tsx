"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import Game from "./Game";
import type { GameAction, RoomView } from "@/lib/coop-types";
import type { Vec3 } from "./model";
import { actionId } from "@/lib/action-id";

type Command = {
  action: GameAction;
  position: Vec3;
  facing?: Vec3;
  actionId: string;
};
async function send(body: object) {
  const res = await fetch("/api/solo/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
  });
  const data = await res.json();
  if (!res.ok)
    throw Object.assign(new Error(data.error), { status: res.status });
  return data as { view: RoomView; legacy?: boolean; resumed?: boolean };
}
export default function SoloGame(props: ComponentProps<typeof Game>) {
  const { soloMatchId: id, name, character } = props;
  const [view, setView] = useState<RoomView | null>(null),
    [legacy, setLegacy] = useState(false);
  const [resumed, setResumed] = useState(false),
    [error, setError] = useState("");
  const [generation, setGeneration] = useState(0);
  const running = useRef(false),
    position = useRef<Vec3 | undefined>(undefined),
    queue = useRef<Command[]>([]);
  const onActivity = useCallback((active: boolean) => {
    running.current = active;
  }, []);
  const move = useCallback((p: Vec3) => {
    position.current = p;
  }, []);
  const act = useCallback((action: GameAction, p: Vec3, facing?: Vec3) => {
    if (queue.current.length < 4)
      queue.current.push({
        action,
        position: { ...p },
        facing,
        actionId: actionId(),
      });
  }, []);
  useEffect(() => {
    let stopped = false,
      opened = false;
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      const command = queue.current[0];
      try {
        const data = await send(
          opened
            ? {
                id,
                running: running.current,
                ...(command ?? { action: "sync", position: position.current }),
              }
            : { action: "open", id, name, character },
        );
        if (stopped) return;
        if (data.legacy) {
          setLegacy(true);
          return;
        }
        if (!opened) {
          setResumed(!!data.resumed);
          opened = true;
        } else if (command) queue.current.shift();
        setView(data.view);
        setError("");
        if (data.view.game.phase === "finished") return;
      } catch (e) {
        if (stopped) return;
        const problem = e as Error & { status?: number };
        setError(problem.message);
        if (problem.status === 409) {
          position.current = undefined;
          queue.current = [];
          opened = false;
          setGeneration((n) => n + 1);
        }
        if ([400, 401, 403, 404, 410].includes(problem.status ?? 0)) return;
      }
      timer = setTimeout(sync, 250);
    }
    void sync();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id, name, character]);
  if (legacy) return <Game {...props} />;
  if (!view)
    return (
      <div className="card p-5" role="status">
        {error || "Открываем район…"}
        {error && (
          <button className="button-secondary" onClick={props.onExit}>
            В лобби
          </button>
        )}
      </div>
    );
  return (
    <Game
      {...props}
      key={generation}
      resumeOnMount={resumed}
      onActivity={onActivity}
      coop={{ view, move, act, error }}
      onExit={async () => {
        await send({ action: "end", id });
        await props.onExit();
      }}
    />
  );
}
