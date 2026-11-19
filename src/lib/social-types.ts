export type GameInvitation = { code: string; matchId: string; from: string };
export type SocialState = {
  username: string;
  friends: string[];
  incoming: string[];
  outgoing: string[];
  invitations: GameInvitation[];
  activeRoom?: { code: string; matchId: string };
};
