import type { PoolClient } from "pg";
import {
  beginStorm,
  getNearbyInteraction,
  interact,
  throwItem,
} from "../game/model";
import {
  isUuid,
  RoomError,
  settle,
  vector,
  type Match,
  type Member,
} from "./game-storage";

export async function saveRoom(client: PoolClient, room: Match) {
  const {rows:[saved]}=await client.query(
    "UPDATE game_matches SET started=$2, world=$3, last_tick=$4, last_seen=$5, revision=revision+CASE WHEN mode='coop' THEN 1 ELSE 0 END WHERE id=$1 RETURNING revision",
    [room.id, room.started, room.world, room.last_tick, room.last_seen],
  );
  room.revision=saved.revision;
}

export async function applyTurn(
  client: PoolClient,
  room: Match,
  players: Member[],
  player: Member,
  body: Record<string, unknown>,
) {
  const action = body.action;
  if (action !== "sync" && action !== "leave" && body.actionId !== undefined) {
    if (!isUuid(body.actionId))
      throw new RoomError("Некорректный номер действия.", 400);
    const receipt = await client.query(
      `INSERT INTO game_events(match_id,player_id,member_id,action_id,event_type,details)
       VALUES ($1,$2,$3,$4,'command',$5) ON CONFLICT(member_id,action_id) DO NOTHING`,
      [room.id, player.player_id, player.id, body.actionId, { action, interaction: body.interaction, target: body.target }],
    );
    if (!receipt.rowCount) {
      await saveRoom(client, room);
      return;
    }
  }
  if (body.position !== undefined) {
    if (!vector(body.position))
      throw new RoomError("Некорректная позиция.", 400);
    const elapsed = Math.max(
      0,
      (room.last_seen.getTime() - player.movement_at.getTime()) / 1000,
    );
    const budget = Math.min(8, player.movement_credit + elapsed * 6.5);
    const distance = Math.hypot(
      body.position.x - player.position.x,
      body.position.z - player.position.z,
    );
    if (distance > budget)
      throw new RoomError("Позиция опережает движение игрока.", 409);
    await client.query(
      "UPDATE game_members SET movement_at=$2,movement_credit=$3 WHERE id=$1",
      [player.id, room.last_seen, budget - distance],
    );
    player.position = body.position;
  }
  if (action !== "sync") {
    if (!room.started) throw new RoomError("Ожидаем второго игрока.", 409);
    const current = {
      ...room.world,
      character: player.character,
      carried: player.carried,
    };
    if (body.interaction !== undefined) {
      const target = getNearbyInteraction(current, player.position);
      if (
        !target ||
        target.kind !== body.interaction ||
        (body.target !== undefined && target.target !== body.target)
      ) {
        throw new RoomError("Объект недоступен.", 409);
      }
    }
    if (action === "interact") room.world = interact(current, player.position);
    else if (action === "throw" && vector(body.facing))
      room.world = throwItem(current, player.position, body.facing);
    else if (action === "storm") {
      room.world = beginStorm(current);
      if (current.phase !== room.world.phase)
        await client.query("SELECT set_config('game.storm_player',$1,true),set_config('game.storm_source','player',true)", [player.player_id]);
    }
    else throw new RoomError("Неизвестное действие.", 400);
    if (
      current.carried !== room.world.carried ||
      current.phase !== room.world.phase
    ) {
      const kind =
        !current.carried && room.world.carried
          ? "pickup"
          : action === "throw"
            ? "throw"
            : room.world.bridge !== current.bridge
              ? "repair"
              : room.world.power !== current.power
                ? "power"
                : room.world.delivered.length !== current.delivered.length
                  ? "delivery"
                  : "storm";
      await client.query(
        "INSERT INTO game_events(match_id,player_id,event_type,item,details) VALUES ($1,$2,$3,$4,$5)",
        [
          room.id,
          player.player_id,
          kind,
          current.carried ?? room.world.carried,
          { position: player.position, target: body.target, power: room.world.power, game_seconds: room.world.elapsed, storm_seconds: room.world.stormElapsed },
        ],
      );
    }
    player.carried = room.world.carried;
    await settle(client, room, players);
  }
  await client.query(
    "UPDATE game_members SET position=$2, carried=$3 WHERE id=$1",
    [player.id, player.position, player.carried],
  );
  await saveRoom(client, room);
}
