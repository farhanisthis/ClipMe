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
import type { Request } from "express";
import bcrypt from "bcryptjs";

// File metadata interface
// 15 minutes in milliseconds
export const CONTENT_TTL_MS = 15 * 60 * 1000;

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
  storeFile(tag: string, file: any): Promise<FileMetadata>;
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
    const room = this.rooms.get(oldRoomTag);
    if (!room) throw new Error("Room not found");
    if (this.rooms.has(newRoomTag)) throw new Error("New tag already exists");
    // Remove old room, create new with same data but new tag
    this.rooms.delete(oldRoomTag);
    const renamedRoom = { ...room, tag: newRoomTag };
    this.rooms.set(newRoomTag, renamedRoom);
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
    return this.clipboards.get(tag);
  }

  async createOrUpdateClipboard(
    insertClipboard: InsertClipboard
  ): Promise<Clipboard> {
    const existing = this.clipboards.get(insertClipboard.tag);
    const clipboard: Clipboard = {
      id: existing?.id || randomUUID(),
      tag: insertClipboard.tag,
      content: insertClipboard.content,
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + CONTENT_TTL_MS),
    };
    this.clipboards.set(insertClipboard.tag, clipboard);
    console.log(`📋 Content saved for room ${insertClipboard.tag} (expires in 15 min)`);
    return clipboard;
  }

  async deleteClipboard(tag: string): Promise<void> {
    const deleted = this.clipboards.delete(tag);
    if (deleted) {
      console.log(`🗑️  Deleted content for room ${tag}`);
    }
  }

  // Room management methods
  async getRoom(tag: string): Promise<Room | undefined> {
    return this.rooms.get(tag.toUpperCase());
  }

  async createRoom(insertRoom: InsertRoom): Promise<Room> {
    const roomTag = insertRoom.tag.toUpperCase();
    const hashedPassword = insertRoom.password
      ? await bcrypt.hash(insertRoom.password, 10)
      : null;

    const room: Room = {
      id: randomUUID(),
      tag: roomTag,
      password: hashedPassword,
      expiresAt:
        insertRoom.expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours default
      isLocked: insertRoom.isLocked || false,
      maxUsers: insertRoom.maxUsers || 10,
      createdAt: new Date(),
    };

    this.rooms.set(roomTag, room);
    console.log(
      `🏠 Room ${roomTag} created with ${
        room.isLocked ? "password protection" : "open access"
      }`
    );
    return room;
  }

  async deleteRoom(tag: string): Promise<void> {
    const roomTag = tag.toUpperCase();
    const deleted = this.rooms.delete(roomTag);
    if (deleted) {
      console.log(`🗑️  Room ${roomTag} deleted`);
    }
  }

  async validateRoomPassword(tag: string, password: string): Promise<boolean> {
    const room = await this.getRoom(tag);
    if (!room || !room.password) {
      return true; // No password required
    }
    return bcrypt.compare(password, room.password);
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

  // File storage methods
  async storeFile(tag: string, file: any): Promise<FileMetadata> {
    const fileMetadata: FileMetadata = {
      id: randomUUID(),
      tag: tag.toUpperCase(),
      originalName: file.originalname,
      mimetype: file.mimetype,
      size: file.size,
      buffer: file.buffer,
      uploadedAt: new Date(),
      expiresAt: new Date(Date.now() + CONTENT_TTL_MS),
    };

    const roomTag = tag.toUpperCase();
    const existingFiles = this.files.get(roomTag) || [];
    existingFiles.push(fileMetadata);
    this.files.set(roomTag, existingFiles);

    console.log(
      `📁 File "${file.originalname}" uploaded for room ${roomTag} (expires in 15 min, ${existingFiles.length} total files)`
    );
    return fileMetadata;
  }

  async getFile(tag: string): Promise<FileMetadata | undefined> {
    const files = this.files.get(tag.toUpperCase());
    return files && files.length > 0 ? files[files.length - 1] : undefined; // Return latest file
  }

  async getFiles(tag: string): Promise<FileMetadata[]> {
    return this.files.get(tag.toUpperCase()) || [];
  }

  async deleteFile(tag: string): Promise<void> {
    const deleted = this.files.delete(tag.toUpperCase());
    if (deleted) {
      console.log(`🗑️  Deleted files for room ${tag.toUpperCase()}`);
    }
  }

  async deleteFileById(tag: string, fileId: string): Promise<void> {
    const roomTag = tag.toUpperCase();
    const files = this.files.get(roomTag);
    if (files) {
      const filteredFiles = files.filter((file) => file.id !== fileId);
      if (filteredFiles.length !== files.length) {
        this.files.set(roomTag, filteredFiles);
        console.log(`🗑️  Deleted file ${fileId} from room ${roomTag}`);
      }
    }
  }

  cleanup(): void {
    const now = Date.now();
    let clipboardsRemoved = 0;
    let filesRemoved = 0;

    // Clean expired clipboards
    this.clipboards.forEach((clipboard, tag) => {
      if (clipboard.expiresAt && clipboard.expiresAt.getTime() <= now) {
        this.clipboards.delete(tag);
        clipboardsRemoved++;
      }
    });

    // Clean expired files
    this.files.forEach((files, tag) => {
      const remaining = files.filter((f) => f.expiresAt.getTime() > now);
      const removed = files.length - remaining.length;
      filesRemoved += removed;
      if (remaining.length === 0) {
        this.files.delete(tag);
      } else if (removed > 0) {
        this.files.set(tag, remaining);
      }
    });

    if (clipboardsRemoved > 0 || filesRemoved > 0) {
      console.log(
        `🧹 Cleanup: removed ${clipboardsRemoved} expired clipboard(s), ${filesRemoved} expired file(s)`
      );
    }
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
