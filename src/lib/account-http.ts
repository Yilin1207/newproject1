import { NextRequest } from "next/server";
import { currentUser } from "./accounts";

export const accountCookie = "district_account";
export function requestUser(request: NextRequest) {
  return currentUser(request.cookies.get(accountCookie)?.value);
}
export function allowJson(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
      request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
    return Response.json({ error: "Требуется запрос с сайта игры." }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && URL.canParse(origin) && new URL(origin).host === request.headers.get("host")) return;
  if (origin && origin !== new URL(request.url).origin)
    return Response.json({ error: "Недопустимый источник запроса." }, { status: 403 });
}
