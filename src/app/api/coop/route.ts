import { roomCommand, RoomError } from "@/lib/coop-server";

import { NextRequest } from "next/server";
import { allowJson, requestUser } from "@/lib/account-http";
import { friendsWith } from "@/lib/accounts";

export async function POST(request: NextRequest) {
  const denied = allowJson(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Неверный запрос." }, { status: 400 });
  try {
    const username = requestUser(request);
    let invitee: string | undefined;
    if (body.action === "invite") {
      if (!username || typeof body.friend !== "string" || !friendsWith(username, body.friend))
        throw new RoomError("Приглашать можно только друзей.", 403);
      invitee = body.friend;
    }
    return Response.json(roomCommand(body, request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "", username, invitee));
  } catch (error) {
    if (error instanceof RoomError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
