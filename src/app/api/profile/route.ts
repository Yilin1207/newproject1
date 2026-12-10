import { apiFailure,checkOrigin } from "@/lib/accounts";
import { transaction } from "@/lib/postgres";
import { guestPlayer, modifyProfile, ProfileError, readProfile } from "@/lib/profile-server";
import { isObject } from "@/lib/profile-types";

export const runtime = "nodejs";
async function profile(request: Request, body?: Record<string, unknown>) {
  try {
    const { data, cookie } = await transaction(async client => {
      const guest = await guestPlayer(request, client);
      if (body && guest.cookie) throw new ProfileError(401, "Разрешите файлы cookie и загрузите профиль ещё раз.");
      if (body) await modifyProfile(client, guest.id, body);
      return { data: await readProfile(client, guest.id), cookie: guest.cookie };
    });
    const headers = new Headers({ "Cache-Control": "private, no-store" });
    if (cookie) {
      headers.set("Set-Cookie", cookie);
      headers.set("X-Guest-Created", "1");
    }
    return Response.json(data, { headers });
  } catch (e) {
    if (!(e instanceof ProfileError)) console.error("Profile database operation failed", e instanceof Error ? e.name : "UnknownError");
    return Response.json({ error: e instanceof ProfileError ? e.message : "Не удалось связаться с базой данных. Попробуйте ещё раз." },
      { status: e instanceof ProfileError ? e.status : 503, headers: { "Cache-Control": "no-store" } });
  }
}
export async function GET(request: Request) { return profile(request); }
export async function POST(request: Request) {
  try {checkOrigin(request);} catch(error){return apiFailure(error);}
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return Response.json({ error: "Требуется JSON." }, { status: 415 });
  const body: unknown = await request.json().catch(() => null);
  if (!isObject(body)) return Response.json({ error: "Некорректный запрос." }, { status: 400 });
  return profile(request, body);
}
