import { roomCommand } from "@/lib/coop-server";
import { gameRequest } from "@/lib/game-route";

export function POST(request: Request) {
  return gameRequest(request, roomCommand, ["create", "join"]);
}
