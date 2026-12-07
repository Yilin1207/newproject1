import { soloCommand } from "@/lib/solo-server";
import { gameRequest } from "@/lib/game-route";

export function POST(request: Request) {
  return gameRequest(request, soloCommand, ["start"]);
}
