import type { Express, Request, Response } from "express";
import multer from "multer";
import { z } from "zod";
import type { Clipboard, Room } from "@shared/schema";
import { MAX_CLIP_LENGTH, MAX_FILE_MIB, MEBIBYTE, ROOM_TAG, type RoomEvent } from "@shared/room";
import { storage, StorageError, type FileMetadata } from "./storage";
import { DEMO_FILE_MIB, DEMO_ROOM } from "@shared/demo";
import { demoDevice, limitDemoWrite } from "./demo";
import { acceptsRoomToken, canEnterRoom, issueRoomToken } from "./room-access";

const passwordSchema = z.string().min(1).refine(password => Buffer.byteLength(password) <= 72, {
  message: "Password must be at most 72 bytes.",
});
const roomInput = z.object({
  tag: z.string().toUpperCase().regex(ROOM_TAG, "Room codes must be four letters or numbers."),
  isLocked: z.boolean().default(false),
  password: passwordSchema.optional(),
  maxUsers: z.number().int().min(1).max(50).default(10),
}).refine(data => !data.isLocked || !!data.password, { message: "A locked room needs a password." });

function uploadFor(maxMiB: number) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxMiB * MEBIBYTE + 1, parts: 2, files: 1, fields: 0 },
  }).single("file");
}
const upload = uploadFor(MAX_FILE_MIB);
const demoUpload = uploadFor(DEMO_FILE_MIB);

let activeUploads = 0;
let activeDemoUploads = 0;
function readUpload(req: Request, res: Response, isDemo: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    (isDemo ? demoUpload : upload)(req, res, error => {
      if (isDemo && error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
        reject(new StorageError(413, "Demo files are limited to " + DEMO_FILE_MIB + " MiB."));
      } else if (error) reject(error);
      else resolve();
    });
  });
}

const attempts = new Map<string, { remaining: number; resetAt: number }>();
let passwordChecks = 0;
async function checkPassword(req: Request, room: Room, value: unknown) {
  const parsed = passwordSchema.safeParse(value);
  if (!parsed.success) return false;
  const now = Date.now();
  const key = req.ip + ":" + room.id;
  let budget = attempts.get(key);
  if (!budget || budget.resetAt <= now) {
    if (attempts.size >= 4096) {
      attempts.forEach((entry, key) => {
        if (entry.resetAt <= now) attempts.delete(key);
      });
      if (attempts.size >= 4096) throw new StorageError(429, "Too many attempts. Try again in a minute.");
    }
    budget = { remaining: 10, resetAt: now + 60_000 };
    attempts.set(key, budget);
  }
  if (budget.remaining <= 0 || passwordChecks >= 8) {
    throw new StorageError(429, "Too many attempts. Try again in a minute.");
  }
  budget.remaining--;
  passwordChecks++;
  try {
    const valid = await storage.validateRoomPassword(room.tag, parsed.data);
    if ((await storage.getRoom(room.tag))?.id !== room.id) {
      throw new StorageError(404, "Room not found.");
    }
    if (valid) budget.remaining++;
    return valid;
  } finally {
    passwordChecks--;
  }
}

function route(handler: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: (error: unknown) => void) => {
    void handler(req, res).catch(next);
  };
}

function roomTag(req: Request): string {
  const tag = req.params.tag?.toUpperCase();
  if (!tag || !ROOM_TAG.test(tag)) throw new StorageError(400, "Room codes must be four letters or numbers.");
  return tag;
}

async function getRoom(req: Request): Promise<Room> {
  const room = await storage.getRoom(roomTag(req));
  if (!room) throw new StorageError(404, "Room not found.");
  return room;
}

async function requireAccess(req: Request, createIfMissing = false): Promise<Room> {
  const rawTag = req.params.tag?.toUpperCase();
  if (rawTag && DEMO_ROOM.test(rawTag)) {
    const room = await storage.getRoom(rawTag);
    if (!room) throw new StorageError(404, "Demo session ended. Reset the demo to start again.");
    if (!demoDevice(room, req.get("x-room-access"))) throw new StorageError(401, "Demo access could not be verified.");
    if (req.method !== "GET" && req.method !== "HEAD") limitDemoWrite(room.tag);
    return room;
  }
  const tag = roomTag(req);
  let room = await storage.getRoom(tag);
  if (!room && createIfMissing) {
    try {
      room = await storage.createRoom({ tag, isLocked: false });
    } catch (error) {
      if (!(error instanceof StorageError) || error.status !== 409) throw error;
      room = await storage.getRoom(tag);
    }
  }
  if (!room) throw new StorageError(404, "Room not found.");
  if (canEnterRoom(room, req.get("x-room-access"))) return room;

  // Accept the original password header for existing API clients.
  if (await checkPassword(req, room, req.get("x-room-password"))) return room;
  throw new StorageError(401, "Room password required.");
}

async function requireManager(req: Request): Promise<Room> {
  const room = await getRoom(req);
  if (!acceptsRoomToken(room, "manage", req.get("x-room-owner"))) {
    throw new StorageError(403, "Room owner access required.");
  }
  return room;
}

function expirationInfo(expiresAt?: Date | null) {
  return {
    expiresAt: expiresAt?.toISOString() ?? null,
    minutesRemaining: expiresAt ? Math.max(0, Math.ceil((expiresAt.getTime() - Date.now()) / 60_000)) : null,
  };
}

function describeRoom(room: Room) {
  const { id, tag, isLocked, maxUsers, createdAt, expiresAt } = room;
  return { id, tag, isLocked, maxUsers, createdAt, expiresAt, requiresPassword: !!isLocked };
}

function describeClip(clip?: Clipboard) {
  return {
    content: clip?.content ?? "",
    updatedAt: clip?.updatedAt ?? new Date(),
    expiresIn: expirationInfo(clip?.expiresAt),
  };
}

function describeFile(file: FileMetadata) {
  return {
    fileId: file.id,
    fileName: file.originalName,
    fileSize: file.size,
    mimetype: file.mimetype,
    uploadedAt: file.uploadedAt,
    ...expirationInfo(file.expiresAt),
  };
}

async function getFile(room: Room, fileId: string) {
  const file = (await storage.getFiles(room.tag)).find(file => file.id === fileId);
  if (!file) throw new StorageError(404, "File not found.");
  return file;
}

export function registerRoutes(
  app: Express,
  broadcast: (room: Room, event: RoomEvent) => void,
  closeRoom: (room: Room) => void,
) {
  app.post("/api/rooms", route(async (req, res) => {
    const data = roomInput.parse(req.body);
    const room = await storage.createRoom({
      ...data,
      password: data.isLocked ? data.password : undefined,
    });
    res.json({ room: describeRoom(room), ownerToken: issueRoomToken(room, "manage") });
  }));

  app.get("/api/rooms/:tag", route(async (req, res) => {
    res.json({ room: describeRoom(await getRoom(req)) });
  }));

  app.post("/api/rooms/:tag/validate", route(async (req, res) => {
    const room = await getRoom(req);
    const valid = !room.isLocked || await checkPassword(req, room, req.body?.password);
    res.json(valid ? { valid, accessToken: issueRoomToken(room, "access") } : { valid });
  }));

  app.patch("/api/rooms/:tag", route(async (req, res) => {
    const room = await requireManager(req);
    const newTag = z.string().toUpperCase().regex(ROOM_TAG).parse(req.body?.newTag);
    const renamed = await storage.renameRoom(room.tag, newTag);
    closeRoom(room);
    res.json({ message: "Room renamed successfully", room: describeRoom(renamed) });
  }));

  app.delete("/api/rooms/:tag", route(async (req, res) => {
    const room = await requireManager(req);
    await storage.deleteRoom(room.tag);
    closeRoom(room);
    res.json({ message: "Room deleted successfully" });
  }));

  app.get("/api/clip/:tag", route(async (req, res) => {
    const room = await requireAccess(req, true);
    const clip = describeClip(await storage.getClipboard(room.tag));
    res.json(DEMO_ROOM.test(room.tag) ? { ...clip, roomExpiresAt: room.expiresAt } : clip);
  }));

  app.post("/api/clip/:tag", route(async (req, res) => {
    const { content } = z.object({ content: z.string().max(MAX_CLIP_LENGTH) }).parse(req.body);
    const room = await requireAccess(req, true);
    const clip = await storage.createOrUpdateClipboard({ tag: room.tag, content });
    broadcast(room, content
      ? { type: "clipboardUpdate", actor: demoDevice(room, req.get("x-room-access")) }
      : { type: "clipboardClear" });
    res.json({ ...describeClip(clip), tag: room.tag, message: "Content saved successfully" });
  }));

  app.delete("/api/clip/:tag", route(async (req, res) => {
    const room = await requireAccess(req);
    await storage.deleteClipboard(room.tag);
    broadcast(room, { type: "clipboardClear" });
    res.json({ message: "Content deleted successfully" });
  }));

  app.post("/api/upload/:tag", route(async (req, res) => {
    const room = await requireAccess(req, true);
    const isDemo = DEMO_ROOM.test(room.tag);
    if (isDemo ? activeDemoUploads >= 2 : activeUploads >= 4) {
      throw new StorageError(503, "Uploads are busy. Try again shortly.");
    }
    if (isDemo) activeDemoUploads++;
    else activeUploads++;
    try {
      await readUpload(req, res, isDemo);
      if (!req.file) throw new StorageError(400, "Choose a file to upload.");
      if ((await storage.getRoom(room.tag))?.id !== room.id) throw new StorageError(404, "Room no longer exists.");
      const file = await storage.storeFile(room.tag, req.file);
      broadcast(room, isDemo
        ? { type: "filesChanged", action: "upload", actor: demoDevice(room, req.get("x-room-access")) }
        : { type: "filesChanged" });
      res.json({ ...describeFile(file), message: "File uploaded successfully" });
    } finally {
      if (isDemo) activeDemoUploads--;
      else activeUploads--;
    }
  }));

  app.get("/api/files/:tag", route(async (req, res) => {
    const room = await requireAccess(req);
    const files = await storage.getFiles(room.tag);
    res.json({
      files: files.map(describeFile),
      totalFiles: files.length,
      totalSize: files.reduce((total, file) => total + file.size, 0),
    });
  }));

  app.get("/api/file/:tag/:fileId", route(async (req, res) => {
    const room = await requireAccess(req);
    res.json(describeFile(await getFile(room, req.params.fileId)));
  }));

  app.get("/api/download/:tag/:fileId", route(async (req, res) => {
    const room = await requireAccess(req);
    const file = await getFile(room, req.params.fileId);
    res.attachment(file.originalName).type("application/octet-stream").send(file.buffer);
  }));

  app.delete("/api/file/:tag/:fileId", route(async (req, res) => {
    const room = await requireAccess(req);
    await storage.deleteFileById(room.tag, req.params.fileId);
    broadcast(room, { type: "filesChanged" });
    res.json({ message: "File deleted successfully" });
  }));
}
