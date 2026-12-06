import {
  type Clipboard,
  type InsertClipboard,
  type Room,
  type InsertRoom,
  type Notification,
  type InsertNotification,
  type Presence,
  type InsertPresence,
} from "@shared/schema";
import { randomUUID } from "crypto";
import { CONTENT_TTL_MS, MAX_FILE_MIB, MAX_ROOM_FILE_MIB, MAX_ROOM_FILES, MEBIBYTE } from "@shared/room";
import { DEMO_FILE_COUNT, DEMO_FILE_MIB, DEMO_ROOM, DEMO_ROOM_FILE_MIB } from "@shared/demo";
import bcrypt from "bcryptjs";

export class StorageError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface FileMetadata {
  id: string;
  tag: string;
  originalName: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
  uploadedAt: Date;
  expiresAt: Date;
}

// Multiple files metadata interface
export interface RoomFiles {
  tag: string;
  files: FileMetadata[];
  totalSize: number;
  fileCount: number;
  lastUpdated: Date;
}

export interface IStorage {
  getRoom(tag: string): Promise<Room | undefined>;
  createRoom(room: InsertRoom): Promise<Room>;
  deleteRoom(tag: string): Promise<void>;
  validateRoomPassword(tag: string, password: string): Promise<boolean>;
  renameRoom(oldTag: string, newTag: string): Promise<Room>;
  // File storage methods
  storeFile(tag: string, file: Express.Multer.File): Promise<FileMetadata>;
  getFile(tag: string): Promise<FileMetadata | undefined>;
  getFiles(tag: string): Promise<FileMetadata[]>;
  deleteFile(tag: string): Promise<void>;
  deleteFileById(tag: string, fileId: string): Promise<void>;
  // Notification methods
  createNotification(notification: InsertNotification): Promise<Notification>;
  getNotifications(tag: string): Promise<Notification[]>;
  // Presence methods
  updatePresence(presence: InsertPresence): Promise<Presence>;
  getPresence(tag: string): Promise<Presence[]>;
  // Cleanup methods
  cleanup(): void;
  destroy(): void;
}

export class MemStorage implements IStorage {
  async renameRoom(
    oldTag: string,
    newTag: string
  ): Promise<Room> {
    const oldRoomTag = oldTag.toUpperCase();
    const newRoomTag = newTag.toUpperCase();
    const room = this.findRoom(oldRoomTag);
    if (!room) throw new StorageError(404, "Room not found.");
    if (this.findRoom(newRoomTag)) throw new StorageError(409, "Room code is already in use.");

    const clipboard = this.clipboards.get(oldRoomTag);
    const files = this.files.get(oldRoomTag);
    this.removeRoom(oldRoomTag);
    const renamedRoom = { ...room, tag: newRoomTag };
    this.rooms.set(newRoomTag, renamedRoom);
    if (clipboard) this.clipboards.set(newRoomTag, { ...clipboard, tag: newRoomTag });
    if (files) this.files.set(newRoomTag, files.map(file => ({ ...file, tag: newRoomTag })));
    return renamedRoom;
  }
  private clipboards: Map<string, Clipboard>;
  private files: Map<string, FileMetadata[]>; // Changed to store arrays of files
  private rooms: Map<string, Room>;
  private notifications: Map<string, Notification[]>;
  private presence: Map<string, Presence[]>;

  constructor() {
    this.clipboards = new Map();
    this.files = new Map();
    this.rooms = new Map();
    this.notifications = new Map();
    this.presence = new Map();
  }

  async getClipboard(tag: string): Promise<Clipboard | undefined> {
    const clipboard = this.clipboards.get(tag);
    if (clipboard?.expiresAt && clipboard.expiresAt.getTime() <= Date.now()) {
      this.clipboards.delete(tag);
      return undefined;
    }
    return clipboard;
  }

  async createOrUpdateClipboard(
    insertClipboard: InsertClipboard
  ): Promise<Clipboard> {
    const existing = this.clipboards.get(insertClipboard.tag);
    const room = this.findRoom(insertClipboard.tag);
    if (DEMO_ROOM.test(insertClipboard.tag) && !room) throw new StorageError(404, "Demo session ended.");
    const roomExpiry = room?.expiresAt?.getTime() ?? Infinity;
    const clipboard: Clipboard = {
      id: existing?.id || randomUUID(),
      tag: insertClipboard.tag,
      content: insertClipboard.content,
      updatedAt: new Date(),
      expiresAt: new Date(Math.min(Date.now() + CONTENT_TTL_MS, roomExpiry)),
    };
    this.clipboards.set(insertClipboard.tag, clipboard);
    return clipboard;
  }

  async deleteClipboard(tag: string): Promise<void> {
    this.clipboards.delete(tag);
  }

  private findRoom(tag: string): Room | undefined {
    const room = this.rooms.get(tag);
    if (room?.expiresAt && room.expiresAt.getTime() <= Date.now()) {
      this.removeRoom(tag);
      return undefined;
    }
    return room;
  }

  async getRoom(tag: string): Promise<Room | undefined> {
    return this.findRoom(tag.toUpperCase());
  }

  async createRoom(insertRoom: InsertRoom): Promise<Room> {
    const tag = insertRoom.tag.toUpperCase();
    if (this.findRoom(tag)) throw new StorageError(409, "Room code is already in use.");
    const password = insertRoom.password ? await bcrypt.hash(insertRoom.password, 10) : null;

    // A password hash yields, so check for concurrent creation before storing.
    if (this.findRoom(tag)) throw new StorageError(409, "Room code is already in use.");
    if (this.rooms.size >= 4096) {
      this.cleanup();
      if (this.rooms.size >= 4096) throw new StorageError(503, "Room capacity reached. Try again later.");
    }
    const room: Room = {
      id: randomUUID(),
      tag,
      password,
      expiresAt: insertRoom.expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000),
      isLocked: insertRoom.isLocked || false,
      maxUsers: insertRoom.maxUsers || 10,
      createdAt: new Date(),
    };
    this.rooms.set(tag, room);
    return room;
  }

  private removeRoom(tag: string) {
    this.rooms.delete(tag);
    this.clipboards.delete(tag);
    this.files.delete(tag);
    this.notifications.delete(tag);
    this.presence.delete(tag);
  }

  async deleteRoom(tag: string): Promise<void> {
    this.removeRoom(tag.toUpperCase());
  }

  async validateRoomPassword(tag: string, password: string): Promise<boolean> {
    const room = this.findRoom(tag.toUpperCase());
    if (!room) return false;
    if (!room.isLocked) return true;
    return !!room.password && bcrypt.compare(password, room.password);
  }

  // Notification methods
  async createNotification(
    insertNotification: InsertNotification
  ): Promise<Notification> {
    const notification: Notification = {
      id: randomUUID(),
      tag: insertNotification.tag || null,
      type: insertNotification.type || null,
      message: insertNotification.message || null,
      createdAt: new Date(),
      read: false,
    };

    const roomTag = insertNotification.tag?.toUpperCase() || "global";
    const notifications = this.notifications.get(roomTag) || [];
    notifications.push(notification);
    this.notifications.set(roomTag, notifications);

    return notification;
  }

  async getNotifications(
    tag: string
  ): Promise<Notification[]> {
    const roomTag = tag.toUpperCase();
    const notifications = this.notifications.get(roomTag) || [];

    return notifications;
  }

  // Presence methods
  async updatePresence(insertPresence: InsertPresence): Promise<Presence> {
    const presence: Presence = {
      id: randomUUID(),
      tag: insertPresence.tag || null,
      online: insertPresence.online || true,
      lastActive: new Date(),
    };

    const roomTag = insertPresence.tag?.toUpperCase() || "global";
    const presenceList = this.presence.get(roomTag) || [];

    // Add new one since userId is removed, we'd need some session id to track individuals. For now just push.
    presenceList.push(presence);

    this.presence.set(roomTag, presenceList);
    return presence;
  }

  async getPresence(tag: string): Promise<Presence[]> {
    const roomTag = tag.toUpperCase();
    return this.presence.get(roomTag) || [];
  }

  async storeFile(tag: string, file: Express.Multer.File): Promise<FileMetadata> {
    const roomTag = tag.toUpperCase();
    const now = Date.now();
    const demo = DEMO_ROOM.test(roomTag);
    const room = this.findRoom(roomTag);
    if (demo && !room) throw new StorageError(404, "Demo session ended.");
    const roomExpiry = room?.expiresAt?.getTime() ?? Infinity;
    let totalSize = 0;
    let fileCount = 0;
    this.files.forEach((_, key) => {
      if (DEMO_ROOM.test(key) !== demo) return;
      for (const existing of this.activeFiles(key, now)) {
        totalSize += existing.size;
        fileCount++;
      }
    });

    const existingFiles = this.files.get(roomTag) || [];
    const roomTotal = existingFiles.reduce((total, item) => total + item.size, 0);
    if (file.size > (demo ? DEMO_FILE_MIB : MAX_FILE_MIB) * MEBIBYTE) {
      throw new StorageError(413, "File exceeds the upload size limit.");
    }
    if (roomTotal + file.size > (demo ? DEMO_ROOM_FILE_MIB : MAX_ROOM_FILE_MIB) * MEBIBYTE
      || existingFiles.length >= (demo ? DEMO_FILE_COUNT : MAX_ROOM_FILES)) {
      throw new StorageError(413, "Room file quota reached. Remove a file or wait for one to expire.");
    }
    if (totalSize + file.size > (demo ? 32 : 240) * MEBIBYTE || fileCount >= (demo ? 96 : 480)) {
      throw new StorageError(503, "Temporary file storage is full. Try again after some files expire.");
    }
    const fileMetadata: FileMetadata = {
      id: randomUUID(),
      tag: roomTag,
      originalName: file.originalname,
      mimetype: file.mimetype,
      size: file.size,
      buffer: file.buffer,
      uploadedAt: new Date(now),
      expiresAt: new Date(Math.min(now + CONTENT_TTL_MS, roomExpiry)),
    };
    existingFiles.push(fileMetadata);
    this.files.set(roomTag, existingFiles);
    return fileMetadata;
  }

  private activeFiles(tag: string, now: number): FileMetadata[] {
    const files = this.files.get(tag) || [];
    const active = files.filter(file => file.expiresAt.getTime() > now);
    if (active.length !== files.length) this.replaceFiles(tag, active);
    return active;
  }

  private replaceFiles(tag: string, files: FileMetadata[]) {
    if (files.length) this.files.set(tag, files);
    else this.files.delete(tag);
  }

  async getFile(tag: string): Promise<FileMetadata | undefined> {
    return this.activeFiles(tag.toUpperCase(), Date.now()).at(-1);
  }

  async getFiles(tag: string): Promise<FileMetadata[]> {
    return this.activeFiles(tag.toUpperCase(), Date.now());
  }

  async deleteFile(tag: string): Promise<void> {
    this.files.delete(tag.toUpperCase());
  }

  async deleteFileById(tag: string, fileId: string): Promise<void> {
    const roomTag = tag.toUpperCase();
    const files = this.activeFiles(roomTag, Date.now());
    this.replaceFiles(roomTag, files.filter(file => file.id !== fileId));
  }

  cleanup(): void {
    const now = Date.now();
    this.rooms.forEach((_, tag) => this.findRoom(tag));
    this.clipboards.forEach((clip, tag) => {
      if (clip.expiresAt && clip.expiresAt.getTime() <= now) this.clipboards.delete(tag);
    });
    this.files.forEach((_, tag) => this.activeFiles(tag, now));
  }

  destroy(): void {
    this.clipboards.clear();
    this.files.clear();
    this.rooms.clear();
    this.notifications.clear();
    this.presence.clear();
    console.log("🧹 All in-memory data cleared.");
  }
}

export const storage = new MemStorage();
