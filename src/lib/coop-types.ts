import type { CharacterId, GameState, Vec3 } from "../game/model";

export type Participant = { name: string; character: CharacterId; position: Vec3; carried: string | null };
export type RoomView = { revision?:number; code: string; matchId: string; started: boolean; manualStart:boolean; host:boolean; ready:boolean; partnerReady:boolean; game: GameState; position?: Vec3; partner?: Participant };
export type GameAction = "interact" | "throw" | "storm";
export type CoopControls = {
  view: RoomView;
  move: (position: Vec3) => void;
  act: (action: GameAction, position: Vec3, facing?: Vec3) => void;
  error: string;
};
export type AdminEvent = { at: number; kind: "create" | "join" | "leave" | "expired" | "admin"; text: string; code?: string };
