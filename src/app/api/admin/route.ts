import { createHash, timingSafeEqual } from "node:crypto";
import { adminOverview, cleanupRooms, closeMany, closeRoom, closeSolo, forceStorm, kickPlayer, sendMessage, setMaintenance } from "@/lib/coop-server";
import { account, apiFailure, checkOrigin, sessionKey } from "@/lib/accounts";
import { transaction } from "@/lib/postgres";
import { isUuid, RoomError } from "@/lib/game-storage";
import { record } from "@/lib/db";
import { gameError } from "@/lib/game-route";

async function authorized(request: Request) {
  if(sessionKey(request) && !request.headers.get("authorization")) {
    try {
      if(request.method!=="GET") checkOrigin(request);
      const allowed=await transaction(async c=>{
        const user=await account(c,request);
        return user && (await c.query("SELECT 1 FROM accounts WHERE player_id=$1 AND is_admin",[user.id])).rowCount;
      });
      if(allowed) return;
      return Response.json({error:"Требуются права администратора."},{status:403});
    } catch(error) {return apiFailure(error);}
  }
  const secret = process.env.DISTRICT_ADMIN_KEY;
  if (!secret) return Response.json({ error: "Задайте DISTRICT_ADMIN_KEY на сервере." }, { status: 503 });
  const header = request.headers.get("authorization") ?? "";
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!header.startsWith("Bearer ") || !timingSafeEqual(digest(header.slice(7)), digest(secret))) {
    return Response.json({ error: "Неверный ключ администратора." }, { status: 401 });
  }
}
async function run(action: () => unknown) {
  try {
    const result = await action() ?? null;
    return Response.json({ ok: true, result });
  } catch (error) {
    return gameError(error);
  }
}
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const roomRef = (value: unknown): value is { code: string; matchId: string } =>
  !!value && typeof value === "object" && text((value as { code?: unknown }).code) && text((value as { matchId?: unknown }).matchId);
const BULK_LIMIT = 200;

function message(body: Record<string, unknown>) {
  const words = body.text;
  if (!text(words)) return Response.json({ error: "Напишите сообщение." }, { status: 400 });
  if (body.target === "all") return run(() => sendMessage(words, "all"));
  if (text(body.id)) return run(() => sendMessage(words, { id: body.id as string }));
  if (roomRef(body)) return run(() => sendMessage(words, { code: body.code, matchId: body.matchId }));
  return Response.json({ error: "Укажите, кому отправить сообщение." }, { status: 400 });
}
function closeSelected(body: Record<string, unknown>) {
  const rooms = Array.isArray(body.rooms) ? body.rooms : [];
  const solos = Array.isArray(body.solos) ? body.solos : [];
  if (!rooms.every(roomRef) || !solos.every(text) || rooms.length + solos.length === 0 || rooms.length + solos.length > BULK_LIMIT) {
    return Response.json({ error: "Выберите игры для завершения." }, { status: 400 });
  }
  return run(() => closeMany({ rooms, solos }));
}

export async function GET(request: Request) {
  const denied = await authorized(request);
  if (denied) return denied;
  try {
    return Response.json(await adminOverview(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return gameError(error);
  }
}

export async function DELETE(request: Request) {
  const denied = await authorized(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (!text(body?.code) || !text(body?.matchId)) return Response.json({ error: "Укажите комнату." }, { status: 400 });
  return run(() => closeRoom(body.code, body.matchId));
}

/** Administrator actions: kick, storm, cleanup, maintenance, end-solo, message, close-many. */
export async function POST(request: Request) {
  const denied = await authorized(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return Response.json({ error: "Неверный запрос." }, { status: 400 });
  const room = text(body.code) && text(body.matchId);
  switch (body.action) {
    case "users": {
      const offset=Number(body.offset ?? 0);
      if(!Number.isSafeInteger(offset)||offset<0) return Response.json({error:"Некорректная страница."},{status:400});
      return run(()=>transaction(async c=>(await c.query("SELECT player_id,username,blocked,created_at FROM accounts ORDER BY created_at DESC,player_id LIMIT 50 OFFSET $1",[offset])).rows));
    }
    case "block": {
      if(!isUuid(body.playerId) || typeof body.blocked!=="boolean") return Response.json({error:"Проверьте параметры."},{status:400});
      return run(()=>transaction(async c=>{
        const account=await c.query("UPDATE accounts SET blocked=$2 WHERE player_id=$1 RETURNING username",[body.playerId,body.blocked]);
        if(!account.rowCount) throw new RoomError("Игрок не найден.",404);
        if(body.blocked) await c.query("DELETE FROM sessions WHERE player_id=$1",[body.playerId]);
        await record(c,"admin",`${account.rows[0].username}: ${body.blocked?"блокировка":"разблокировка"}.`);
        return {blocked:body.blocked};
      }));
    }
    case "kick":
      if (!room || !text(body.playerId)) return Response.json({ error: "Укажите комнату и игрока." }, { status: 400 });
      return run(() => kickPlayer(body.code, body.matchId, body.playerId));
    case "storm":
      if (!room) return Response.json({ error: "Укажите комнату." }, { status: 400 });
      return run(() => forceStorm(body.code, body.matchId));
    case "cleanup": {
      const minutes = Number(body.idleMinutes ?? 5);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 60) return Response.json({ error: "Укажите от 1 до 60 минут." }, { status: 400 });
      return run(async () => ({ closed: await cleanupRooms(minutes) }));
    }
    case "end-solo":
      if (!text(body.id)) return Response.json({ error: "Укажите игру." }, { status: 400 });
      return run(() => closeSolo(body.id));
    case "maintenance":
      if (typeof body.enabled !== "boolean") return Response.json({ error: "Укажите режим обслуживания." }, { status: 400 });
      return run(() => setMaintenance(body.enabled ? String(body.message ?? "") : null));
    case "message":
      return message(body);
    case "close-many":
      return closeSelected(body);
    default:
      return Response.json({ error: "Неизвестное действие." }, { status: 400 });
  }
}
