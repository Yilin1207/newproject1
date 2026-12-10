import { coopRequest } from "@/lib/coop-request";
import { apiFailure, checkOrigin, ApiError } from "@/lib/accounts";
import { gameError } from "@/lib/game-route";
import { transaction } from "@/lib/postgres";
import {readJson} from "@/lib/json-body";

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const body = await readJson(request);
    const {data,cookie} = await transaction(client=>coopRequest(client,request,body));
    return Response.json(data,{headers:cookie ? {"Set-Cookie":cookie} : undefined});
  } catch(error) { return error instanceof ApiError ? apiFailure(error) : gameError(error); }
}
