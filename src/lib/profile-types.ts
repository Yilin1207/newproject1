export const characters = [
  {
    id: "mira",
    name: "Мира",
    role: "Забота о соседях",
    color: "#90b7a0",
    description: "Знает всех в районе и всегда готова помочь.",
  },
  {
    id: "sasha",
    name: "Саша",
    role: "Мастер на все руки",
    color: "#dfa084",
    description: "Починит мост и найдёт выход из любой ситуации.",
  },
  {
    id: "ren",
    name: "Рен",
    role: "Светлая голова",
    color: "#a7a0c4",
    description: "Разбирается в технике и продумывает всё наперёд.",
  },
  {
    id: "tim",
    name: "Тим",
    role: "Душа команды",
    color: "#d7b56e",
    description: "Умеет договариваться и объединять соседей.",
  },
] as const;
export type CharacterId = (typeof characters)[number]["id"];
export type Power = "shelter" | "shop" | null;
export type DemoRoom = {
  code: string;
  matchId: string | null;
  ready: boolean;
  phase: "lobby" | "preparing" | "finished";
  supplies: boolean;
  bridge: boolean;
  power: Power;
};
export type Result = {
  mode?: "coop";
  id: string;
  date: string;
  title: string;
  score: number;
  power: Power;
  personalComplete?: boolean;
  character?: CharacterId;
  durationSeconds?: number;
  suppliesCount?: number;
  bridge?: boolean;
};
export type DemoState = {
  name: string;
  character: CharacterId;
  notifications: boolean;
  reducedMotion: boolean;
  gameSettings: GameSettings;
  room: DemoRoom | null;
  history: Result[];
};
export type GameSettings = { volume: number; sensitivity: number; quality: "high" | "low" };
export const defaultSettings: GameSettings = { volume: 0.25, sensitivity: 1, quality: "high" };
export const initialProfile: DemoState = {
  name: "Сосед", character: "mira", notifications: true, reducedMotion: false,
  gameSettings: defaultSettings, room: null, history: [],
};
export const isCharacter = (value: unknown): value is CharacterId => characters.some(c => c.id === value);
export const isPower = (value: unknown): value is Power => value === null || value === "shelter" || value === "shop";
export const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
export const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

function legacyResult(row: unknown): Result[] {
  if (!isObject(row) || row.demo === true || typeof row.id !== "string" || !row.id ||
      typeof row.title !== "string" || typeof row.date !== "string" || !Number.isFinite(Date.parse(row.date)) ||
      !inRange(row.score, 0, 3) || !Number.isInteger(row.score) || !isPower(row.power)) return [];
  return [{
    id: row.id, title: row.title, date: new Date(row.date).toISOString(), score: row.score, power: row.power,
    ...(row.mode === "coop" ? { mode: row.mode } : {}),
    ...(isCharacter(row.character) ? { character: row.character } : {}),
    ...(typeof row.bridge === "boolean" ? { bridge: row.bridge } : {}),
    ...(typeof row.personalComplete === "boolean" ? { personalComplete: row.personalComplete } : {}),
    ...(inRange(row.suppliesCount, 0, 3) && Number.isInteger(row.suppliesCount) ? { suppliesCount: row.suppliesCount } : {}),
    ...(inRange(row.durationSeconds, 0, 2147483647) && Number.isInteger(row.durationSeconds) ? { durationSeconds: row.durationSeconds } : {}),
  }];
}

// Legacy clients kept at most 30 actual results and had no server-side match ID.
export function legacyProfile(value: unknown, settings: unknown): DemoState {
  const data = isObject(value) ? value : {};
  const room = data.room;
  const gameSettings = isObject(settings) ? settings : {};
  return {
    name: typeof data.name === "string" && data.name.trim().length >= 2 ? data.name.trim().slice(0, 24) : initialProfile.name,
    character: isCharacter(data.character) ? data.character : initialProfile.character,
    notifications: typeof data.notifications === "boolean" ? data.notifications : true,
    reducedMotion: typeof data.reducedMotion === "boolean" ? data.reducedMotion : false,
    gameSettings: {
      volume: inRange(gameSettings.volume, 0, 1) ? gameSettings.volume : defaultSettings.volume,
      sensitivity: inRange(gameSettings.sensitivity, 0.4, 2) ? gameSettings.sensitivity : defaultSettings.sensitivity,
      quality: gameSettings.quality === "low" ? "low" : "high",
    },
    history: Array.isArray(data.history) ? data.history.slice(0, 30).flatMap(legacyResult) : [],
    room: isObject(room) && typeof room.code === "string" && /^[A-Z0-9]{6}$/.test(room.code) &&
      (room.phase === "lobby" || room.phase === "preparing" || room.phase === "finished") &&
      typeof room.ready === "boolean" && typeof room.bridge === "boolean" && typeof room.supplies === "boolean" && isPower(room.power)
      ? { code: room.code, phase: room.phase, ready: room.ready, supplies: room.supplies, bridge: room.bridge, power: room.power, matchId: null } : null,
  };
}
