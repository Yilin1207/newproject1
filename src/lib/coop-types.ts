import type { CharacterId, GameState, Vec3 } from "../game/model";

export type Participant = { name: string; character: CharacterId; position: Vec3; carried: string | null };
export type RoomView = { code: string; matchId: string; started: boolean; selfName: string; invited?: string; game: GameState; partner?: Participant };
export type GameAction = "interact" | "throw" | "storm";
export type CoopControls = {
  view: RoomView;
  move: (position: Vec3) => void;
  act: (action: GameAction, position: Vec3, facing?: Vec3) => void;
  error: string;
};
