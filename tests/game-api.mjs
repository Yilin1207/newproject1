import { POST as coop } from "../src/app/api/coop/route.ts";
import { POST as solo } from "../src/app/api/solo/route.ts";

export async function post(handler, body, token = "", cookie = "") {
  return handler(new Request("http://localhost/api/game", {
    method: "POST", headers: { authorization: "Bearer " + token, cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
}
async function command(handler, body, token, cookie) {
  const response = await post(handler, body, token, cookie);
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return { ...result, cookie: response.headers.get("set-cookie")?.split(";")[0] };
}
export async function roomCommand(body, credential = "", cookie = "") {
  const result = await command(coop,body,"",cookie || credential);
  return {...result,token:result.cookie ?? (cookie || credential)};
}
export async function soloCommand(body, credential="", cookie="") {
  const result=await command(solo,body,"",cookie || credential);
  return {...result,token:result.cookie ?? (cookie || credential)};
}
