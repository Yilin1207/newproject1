import type { PoolClient } from "pg";
import { ApiError, apiFailure, checkOrigin } from "./accounts";
import { RoomError } from "./game-storage";
import { guestPlayer } from "./profile-server";
import { transaction } from "./postgres";

export function gameError(error: unknown) {
  if (error instanceof RoomError) return Response.json({ error: error.message }, { status: error.status });
  console.error("[game] database request failed", error instanceof Error ? error.name : "unknown");
  return Response.json({ error: "Не удалось сохранить или загрузить игру. Повторите попытку." }, { status: 503 });
}
type Command = (client: PoolClient, body: Record<string, unknown>, token: string, owner?: string) => Promise<unknown>;
export async function gameRequest(request: Request, command: Command, registrations: string[]) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Неверный запрос." }, { status: 400 });

  try {
    checkOrigin(request);
    const { result, cookie } = await transaction(async client => {
      const guest = await guestPlayer(request, client);
      if(guest.cookie && !registrations.includes(body.action)) throw new RoomError("Игра не найдена.",404);
      const result = await command(client, body, "", guest.id);
      return { result, cookie: guest?.cookie };
    });
    return Response.json(result, { headers: cookie ? { "Set-Cookie": cookie } : undefined });
  } catch (error) {
    return error instanceof ApiError ? apiFailure(error) : gameError(error);
  }
}
