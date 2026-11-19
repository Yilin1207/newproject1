import { NextRequest, NextResponse } from "next/server";
import { AccountError, authenticate, changeFriendship, friendshipLists, logout, sessionSeconds } from "@/lib/accounts";
import { accountCookie, allowJson, requestUser } from "@/lib/account-http";
import { socialRooms } from "@/lib/coop-server";

function state(username?: string) {
  return NextResponse.json({ account: username ? { username, ...friendshipLists(username), ...socialRooms(username) } : null },
    { headers: { "Cache-Control": "private, no-store" } });
}
export function GET(request: NextRequest) {
  return state(requestUser(request));
}
export async function POST(request: NextRequest) {
  const denied = allowJson(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (typeof body?.action !== "string") return Response.json({ error: "Неверный запрос." }, { status: 400 });
  try {
    if (body.action === "login" || body.action === "register") {
      const { username, token } = await authenticate(body.action === "register", body.username, body.password);
      logout(request.cookies.get(accountCookie)?.value);
      const response = state(username);
      response.cookies.set(accountCookie, token, { httpOnly: true, sameSite: "lax", path: "/",
        secure: process.env.NODE_ENV === "production" || request.nextUrl.protocol === "https:", maxAge: sessionSeconds });
      return response;
    }
    if (body.action === "logout") {
      logout(request.cookies.get(accountCookie)?.value);
      const response = state();
      response.cookies.delete(accountCookie);
      return response;
    }
    const username = requestUser(request);
    if (!username) throw new AccountError("Войдите в аккаунт.", 401);
    changeFriendship(username, body.action, body.username);
    return state(username);
  } catch (error) {
    if (error instanceof AccountError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
