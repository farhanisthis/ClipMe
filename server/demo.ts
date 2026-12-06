import { randomBytes } from "node:crypto";
import type { Express, Request } from "express";
import { DEMO_ROOM, DEMO_TTL_MS, type DemoDevice } from "@shared/demo";
import type { Room } from "@shared/schema";
import { acceptsRoomToken, issueRoomToken } from "./room-access";
import { storage, StorageError } from "./storage";

const allowedOrigins = new Set((process.env.CLIPME_DEMO_ORIGINS ?? "").split(",").flatMap(value => {
  const origin = value.trim();
  if (!origin) return [];
  const url = new URL(origin);
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!local && url.protocol !== "https:") || url.origin !== origin) {
    throw new Error("CLIPME_DEMO_ORIGINS must contain exact HTTPS origins or HTTP loopback origins.");
  }
  return [origin];
}));

const sessions = new Map<string, { origin: string; expiresAt: number }>();
const resets = new Set<string>();
const budgets = new Map<string, { remaining: number; until: number }>();

export function cleanupDemos(now = Date.now()) {
  sessions.forEach((session, key) => {
    if (session.expiresAt <= now) sessions.delete(key);
  });
  budgets.forEach((budget, key) => {
    if (budget.until <= now) budgets.delete(key);
  });
}

function consume(key: string, limit: number) {
  const now = Date.now();
  let budget = budgets.get(key);
  if (!budget || budget.until <= now) {
    if (budgets.size >= 4096) cleanupDemos(now);
    if (budgets.size >= 4096) throw new StorageError(429, "Demo is busy. Try again in a minute.");
    budget = { remaining: limit, until: now + 60_000 };
    budgets.set(key, budget);
  }
  if (budget.remaining <= 0) throw new StorageError(429, "Demo limit reached. Try again in a minute.");
  budget.remaining--;
}

export function limitDemoWrite(tag: string) {
  if (DEMO_ROOM.test(tag)) consume("write:" + tag, 36);
}

export function demoDevice(room: Room, token: unknown): DemoDevice | undefined {
  if (!DEMO_ROOM.test(room.tag)) return;
  if (acceptsRoomToken(room, "demo-mobile", token)) return "mobile";
  if (acceptsRoomToken(room, "demo-desktop", token)) return "desktop";
}

async function createDemo(origin: string) {
  const now = Date.now();
  cleanupDemos(now);
  if (sessions.size >= 128) throw new StorageError(503, "Demo capacity reached. Try again shortly.");
  const tag = "D-" + randomBytes(16).toString("hex").toUpperCase();
  const expiresAt = now + DEMO_TTL_MS;
  // Reserve capacity synchronously before creating the backing room.
  sessions.set(tag, { origin, expiresAt });
  try {
    const room = await storage.createRoom({ tag, isLocked: true, maxUsers: 2, expiresAt: new Date(expiresAt) });
    const frame = (device: DemoDevice) => "/embed/" + tag + "?" + new URLSearchParams({ device, parent: origin })
      + "#access=" + issueRoomToken(room, device === "mobile" ? "demo-mobile" : "demo-desktop");
    return { id: tag, expiresAt, resetToken: issueRoomToken(room, "manage"), frames: { mobile: frame("mobile"), desktop: frame("desktop") } };
  } catch (error) {
    sessions.delete(tag);
    throw error;
  }
}

export function registerDemo(app: Express, closeRoom: (room: Room) => void) {
  app.use((req, res, next) => {
    if (req.path.startsWith("/embed/")) {
      const parent = req.query.parent;
      if (typeof parent !== "string" || !allowedOrigins.has(parent)) {
        res.set("Content-Security-Policy", "frame-ancestors 'none'").status(403).send("This demo origin is unavailable.");
        return;
      }
      res.set("Content-Security-Policy", "frame-ancestors " + parent);
      res.set("Referrer-Policy", "no-referrer");
      res.set("Cache-Control", "no-store");
      res.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), clipboard-read=()");
    } else if (req.accepts("html") && !req.path.startsWith("/api/")) {
      res.set("Content-Security-Policy", "frame-ancestors 'none'");
    }
    next();
  });

  app.use("/api/demo", (req, res, next) => {
    const origin = req.get("Origin");
    res.vary("Origin");
    if (!origin || !allowedOrigins.has(origin)) {
      res.status(403).json({ message: "This demo origin is unavailable." });
      return;
    }
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Access-Control-Allow-Methods", "POST");
    res.set("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.post("/api/demo/sessions", async (req, res, next) => {
    try {
      if (!req.is("application/json")) throw new StorageError(415, "Use JSON to initialize the demo.");
      consume("start:global", 60);
      consume("start:" + req.ip, 20);
      res.status(201).json(await createDemo(req.get("Origin")!));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/demo/sessions/:tag/reset", async (req: Request, res, next) => {
    const tag = req.params.tag;
    let acquired = false;
    try {
      if (!req.is("application/json")) throw new StorageError(415, "Use JSON to reset the demo.");
      const origin = req.get("Origin")!;
      if (!DEMO_ROOM.test(tag) || sessions.get(tag)?.origin !== origin) {
        throw new StorageError(404, "Demo session ended.");
      }
      if (resets.has(tag)) throw new StorageError(409, "A reset is already in progress.");
      resets.add(tag);
      acquired = true;
      const room = await storage.getRoom(tag);
      if (!room) throw new StorageError(404, "Demo session ended.");
      if (!acceptsRoomToken(room, "manage", req.body?.resetToken)) throw new StorageError(403, "Reset could not be authorized.");
      consume("start:global", 60);
      consume("start:" + req.ip, 20);
      sessions.delete(tag);
      await storage.deleteRoom(tag);
      closeRoom(room);
      res.status(201).json(await createDemo(origin));
    } catch (error) {
      next(error);
    } finally {
      if (acquired) resets.delete(tag);
    }
  });
}
