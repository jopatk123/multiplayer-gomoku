import {
  BOARD_SIZE,
  DEFAULT_TURN_SECONDS,
  MAX_TURN_SECONDS,
  MIN_TURN_SECONDS,
  type Capacity,
  type MatchState,
} from "./engine/types.ts";

export const ROOM_ID_RE = /^[A-HJ-NP-Z2-9]{6}$/;
export const SESSION_TOKEN_RE = /^[a-f0-9]{64}$/;
export const EXPIRED_SESSION_MESSAGE = "会话无效或已过期";
export const SESSION_REPLACED_CLOSE_CODE = 4001;
export const SESSION_REPLACED_MESSAGE = "此座位已在另一个页面连接";
export const MAX_CLIENT_MESSAGE_BYTES = 4096;
export const MAX_PLAYER_NAME_LENGTH = 8;
export const PLAYER_NAME_CHAR_RE = /[\u4e00-\u9fffA-Za-z0-9]/;
export const PLAYER_NAME_RE = /^[\u4e00-\u9fffA-Za-z0-9]{1,8}$/;
export const PLAYER_NAME_RULE = "名称须为 1～8 个中文、字母或数字";

export type ClientMessage =
  | { type: "create"; capacity: Capacity; turnSeconds: number; name?: string }
  | { type: "join"; roomId: string; name?: string }
  | { type: "resume"; sessionToken: string }
  | { type: "start" }
  | { type: "place"; x: number; y: number }
  | { type: "ready"; ready: boolean }
  | { type: "rename"; name: string }
  | { type: "quit" };

export type SeatPresence = {
  playerId: string;
  online: boolean;
  reconnectDeadlineMs: number | null;
};

export type ServerMessage =
  | {
      type: "state";
      roomId: string;
      playerId: string;
      sessionToken: string;
      remainingMs: number;
      reconnectGraceMs: number;
      match: MatchState;
      presence: SeatPresence[];
    }
  | { type: "error"; message: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asCapacity(value: unknown): Capacity {
  if (value === 3 || value === 5) return value;
  throw new Error("仅支持 3 人或 5 人局");
}

function asInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || !Number.isSafeInteger(value)) {
    throw new Error(`${label}无效`);
  }
  return value;
}

export function asTurnSeconds(value: unknown): number {
  const seconds = value === undefined ? DEFAULT_TURN_SECONDS : asInt(value, "每手限时");
  if (seconds < MIN_TURN_SECONDS || seconds > MAX_TURN_SECONDS) {
    throw new Error(`每手限时须为 ${MIN_TURN_SECONDS}–${MAX_TURN_SECONDS} 秒`);
  }
  return seconds;
}

export function sanitizePlayerNameInput(raw: string): string {
  let out = "";
  for (const ch of raw) {
    if (PLAYER_NAME_CHAR_RE.test(ch) && out.length < MAX_PLAYER_NAME_LENGTH) out += ch;
  }
  return out;
}

export function parsePlayerName(value: unknown): string {
  if (typeof value !== "string") throw new Error("名称无效");
  const name = value.trim();
  if (!PLAYER_NAME_RE.test(name)) throw new Error(PLAYER_NAME_RULE);
  return name;
}

function optionalPlayerName(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error("名称无效");
  if (value.trim() === "") return undefined;
  return parsePlayerName(value);
}

export function parseClientMessage(raw: string, maxBytes = MAX_CLIENT_MESSAGE_BYTES): ClientMessage {
  if (typeof raw !== "string") {
    throw new Error("无效消息");
  }
  if (new TextEncoder().encode(raw).length > maxBytes) {
    throw new Error("消息过大");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("无效消息");
  }
  if (!isPlainObject(parsed) || typeof parsed.type !== "string") {
    throw new Error("无效消息");
  }

  switch (parsed.type) {
    case "create": {
      const name = optionalPlayerName(parsed.name);
      return {
        type: "create",
        capacity: asCapacity(parsed.capacity),
        turnSeconds: asTurnSeconds(parsed.turnSeconds),
        ...(name ? { name } : {}),
      };
    }
    case "join": {
      if (typeof parsed.roomId !== "string") throw new Error("房间号无效");
      const roomId = parsed.roomId.trim().toUpperCase();
      if (!ROOM_ID_RE.test(roomId)) throw new Error("房间号无效");
      const name = optionalPlayerName(parsed.name);
      return name ? { type: "join", roomId, name } : { type: "join", roomId };
    }
    case "resume": {
      if (typeof parsed.sessionToken !== "string" || !SESSION_TOKEN_RE.test(parsed.sessionToken)) {
        throw new Error("会话无效");
      }
      return { type: "resume", sessionToken: parsed.sessionToken };
    }
    case "start":
      return { type: "start" };
    case "place": {
      const x = asInt(parsed.x, "坐标");
      const y = asInt(parsed.y, "坐标");
      if (x < 0 || y < 0 || x >= BOARD_SIZE || y >= BOARD_SIZE) {
        throw new Error("落子超出棋盘");
      }
      return { type: "place", x, y };
    }
    case "ready": {
      if (typeof parsed.ready !== "boolean") throw new Error("准备状态无效");
      return { type: "ready", ready: parsed.ready };
    }
    case "rename":
      return { type: "rename", name: parsePlayerName(parsed.name) };
    case "quit":
      return { type: "quit" };
    default:
      throw new Error("未知消息");
  }
}
