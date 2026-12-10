import {readJson} from "@/lib/json-body";
import { ApiError, apiFailure, checkOrigin } from "@/lib/accounts";
import { advanceGame } from "@/game/model";
import { applyTurn } from "@/lib/game-turn";
import { close, isUuid, members, settle, type Match } from "@/lib/game-storage";
import { gameError } from "@/lib/game-route";
import { guestPlayer } from "@/lib/profile-server";
import { startSolo } from "@/lib/solo-server";
import { transaction } from "@/lib/postgres";

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const body = await readJson(request);
    if (
      !body ||
      !isUuid(body.id) ||
      typeof body.action!=="string" || !["open", "sync", "interact", "throw", "storm", "end"].includes(
        body.action,
      ) ||
      body.game !== undefined ||
      body.world !== undefined
    )
      throw new ApiError(400, "Некорректное действие.");
    const data = await transaction(async (c) => {
      const owner = await guestPlayer(request, c);
      if (owner.cookie) throw new ApiError(401, "Загрузите профиль.");
      if (body.action === "open") await startSolo(c, body, owner.id, true);
      const {
        rows: [match],
      } = await c.query<Match>(
        `SELECT m.* FROM game_matches m WHERE m.id=$1 AND mode='solo'
        AND EXISTS (SELECT 1 FROM game_members p WHERE p.match_id=m.id AND p.player_id=$2) FOR UPDATE`,
        [body.id, owner.id],
      );
      if (!match) throw new ApiError(404, "Игра не найдена.");
      if (!match.authoritative_solo && body.action === "open")
        return { legacy: true };
      if (match.closed_at && body.action === "end") return { ok: true };
      if (!match.authoritative_solo || match.closed_at)
        throw new ApiError(410, "Игра завершена.");
      const players = await members(c, match.id);
      const player = players[0];
      if (!player || player.player_id !== owner.id)
        throw new ApiError(403, "Нет доступа к игре.");
      const now = new Date();
      if (match.solo_running)
        match.world = advanceGame(
          match.world,
          Math.min(
            1,
            Math.max(0, (now.getTime() - match.last_tick.getTime()) / 1000),
          ),
        );
      match.last_tick = match.last_seen = now;
      if (match.notice)
        match.world = {
          ...match.world,
          lastMessage: match.notice,
          events: [...match.world.events, match.notice].slice(-8),
        };
      const action =
        body.action === "open" || body.action === "end" ? "sync" : body.action;
      await applyTurn(c, match, players, player, { ...body, action });
      await settle(c, match, players);
      const running = body.running === true && match.world.phase !== "finished";
      await c.query(
        "UPDATE game_matches SET solo_running=$2,revision=revision+$3,notice=NULL WHERE id=$1",
        [match.id, running, running ? 1 : 0],
      );
      if (body.action === "end") await close(c, match, "leave");
      return {
        resumed: match.revision > 0,
        view: {
          matchId: match.id,
          code: "",
          started: true,
          manualStart: false,
          host: true,
          ready: true,
          partnerReady: false,
          position: player.position,
          game: { ...match.world, carried: player.carried },
        },
      };
    });
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return error instanceof ApiError ? apiFailure(error) : gameError(error);
  }
}
