import { createHash, timingSafeEqual } from "node:crypto";
import { closeRoom, listRooms, RoomError } from "@/lib/coop-server";

function authorized(request: Request) {
  const secret = process.env.DISTRICT_ADMIN_KEY;
  if (!secret) return Response.json({ error: "Задайте DISTRICT_ADMIN_KEY на сервере." }, { status: 503 });
  const header = request.headers.get("authorization") ?? "";
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!header.startsWith("Bearer ") || !timingSafeEqual(digest(header.slice(7)), digest(secret))) {
    return Response.json({ error: "Неверный ключ администратора." }, { status: 401 });
  }
}
export async function GET(request: Request) {
  return authorized(request) ?? Response.json({ rooms: listRooms() }, { headers: { "Cache-Control": "no-store" } });
}
export async function DELETE(request: Request) {
  const denied = authorized(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (typeof body?.code !== "string" || typeof body?.matchId !== "string") return Response.json({ error: "Укажите комнату." }, { status: 400 });
  try {
    closeRoom(body.code, body.matchId);
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof RoomError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
