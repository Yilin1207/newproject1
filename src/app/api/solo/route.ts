import { RoomError, soloCommand } from "@/lib/coop-server";

/** Single-player games report their progress here so they appear on the administrator dashboard. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Неверный запрос." }, { status: 400 });
  try {
    return Response.json(soloCommand(body, request.headers.get("authorization")?.replace(/^Bearer /, "") ?? ""));
  } catch (error) {
    if (error instanceof RoomError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
