import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Room } from "@shared/schema";

const secret = randomBytes(32);
type Permission = "access" | "manage" | "demo-mobile" | "demo-desktop";

export function issueRoomToken(room: Room, permission: Permission): string {
  return createHmac("sha256", secret).update(permission + ":" + room.id).digest("hex");
}

export function acceptsRoomToken(room: Room, permission: Permission, token: unknown): boolean {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(issueRoomToken(room, permission)));
}

export function canEnterRoom(room: Room, token: unknown): boolean {
  return !room.isLocked || acceptsRoomToken(room, "access", token);
}
