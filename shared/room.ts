import type { DemoDevice } from "./demo";

export const ROOM_TAG = /^[A-Z0-9]{4}$/;
export const CONTENT_TTL_MS = 15 * 60 * 1000;
export const MAX_CLIP_LENGTH = 10_000;

export const MAX_FILE_MIB = 20;
export const MAX_ROOM_FILE_MIB = 60;
export const MAX_ROOM_FILES = 20;
export const MEBIBYTE = 1024 * 1024;

export type RoomEvent =
  | { type: "joined"; count: number }
  | { type: "userCount"; count: number }
  | { type: "clipboardUpdate"; actor?: DemoDevice }
  | { type: "clipboardClear" }
  | { type: "filesChanged"; actor?: DemoDevice; action?: "upload" | "delete" };
