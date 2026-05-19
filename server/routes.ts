import type { Express } from "express";
import { createServer, type Server } from "http";
import multer from "multer";
import { storage } from "./storage";
import {
  insertClipboardSchema,
  insertRoomSchema,
} from "@shared/schema";
import { z } from "zod";
import bcrypt from "bcryptjs";

// Room access validation middleware
const validateRoomAccess = async (req: any, res: any, next: any) => {
  try {
    const tag = req.params.tag?.toUpperCase();
    if (!tag) return next();

    const room = await storage.getRoom(tag);
    if (!room) {
      // Room doesn't exist, create it as open room
      await storage.createRoom({ tag, isLocked: false });
      console.log(`🏠 Auto-created room ${tag} for clipboard access`);
      return next();
    }

    if (room.isLocked && room.password) {
      const providedPassword =
        req.headers["x-room-password"] || req.body.roomPassword;

      if (!providedPassword) {
        return res.status(401).json({
          message: "Room is locked",
          requiresPassword: true,
        });
      }

      const isValid = await storage.validateRoomPassword(tag, providedPassword);
      if (!isValid) {
        return res.status(401).json({
          message: "Invalid room password",
          requiresPassword: true,
        });
      }
    }

    next();
  } catch (error) {
    console.error("Room access validation error:", error);
    res.status(500).json({ message: "Internal server error" });
  }
};

// Configure multer for file uploads (memory storage)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 1024 * 1024 * 1024, // 1GB limit
  },
});

// Helper function to get expiration info
function getExpirationInfo(expiresAt: Date | null): {
  minutesRemaining: number | null;
  expiresAt: string | null;
} {
  if (!expiresAt) {
    return { minutesRemaining: null, expiresAt: null };
  }
  const remaining = Math.max(0, Math.ceil((expiresAt.getTime() - Date.now()) / 60000));
  return {
    minutesRemaining: remaining,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function registerRoutes(app: Express): Promise<Server> {
  // Rename a room
  app.patch("/api/rooms/:tag", async (req, res) => {
    try {
      const oldTag = req.params.tag?.toUpperCase();
      const { newTag } = req.body;
      if (
        !oldTag ||
        !newTag ||
        newTag.length !== 4 ||
        !/^[A-Z0-9]{4}$/.test(newTag)
      ) {
        return res.status(400).json({
          message: "Invalid new tag. Must be 4 alphanumeric characters.",
        });
      }
      const renamedRoom = await storage.renameRoom(oldTag, newTag);
      res.json({
        message: "Room renamed successfully",
        room: {
          id: renamedRoom.id,
          tag: renamedRoom.tag,
          isLocked: renamedRoom.isLocked,
          maxUsers: renamedRoom.maxUsers,
          createdAt: renamedRoom.createdAt,
        },
      });
    } catch (error: any) {
      if (
        error.message === "Room not found" ||
        error.message === "Unauthorized" ||
        error.message === "New tag already exists"
      ) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error renaming room:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // Delete a room
  app.delete("/api/rooms/:tag", async (req, res) => {
    try {
      const tag = req.params.tag?.toUpperCase();
      const room = await storage.getRoom(tag);
      if (!room) {
        return res.status(404).json({ message: "Room not found" });
      }
      await storage.deleteRoom(tag);
      res.json({ message: "Room deleted successfully" });
    } catch (error) {
      console.error("Error deleting room:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // Room management routes
  app.post("/api/rooms", async (req, res) => {
    try {
      const roomData = insertRoomSchema.parse(req.body);
      const room = await storage.createRoom(roomData);

      res.json({
        message: "Room created successfully",
        room: {
          id: room.id,
          tag: room.tag,
          isLocked: room.isLocked,
          maxUsers: room.maxUsers,
          createdAt: room.createdAt,
        },
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res
          .status(400)
          .json({ message: error.errors[0]?.message || "Invalid input" });
      }
      console.error("Error creating room:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });

  app.get("/api/rooms/:tag", async (req, res) => {
    try {
      const tag = req.params.tag?.toUpperCase();
      const room = await storage.getRoom(tag);

      if (!room) {
        return res.status(404).json({ message: "Room not found" });
      }

      res.json({
        room: {
          id: room.id,
          tag: room.tag,
          isLocked: room.isLocked,
          maxUsers: room.maxUsers,
          createdAt: room.createdAt,
          requiresPassword: !!room.password,
        },
      });
    } catch (error) {
      console.error("Error fetching room:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });

  app.post("/api/rooms/:tag/validate", async (req, res) => {
    try {
      const tag = req.params.tag?.toUpperCase();
      const { password } = req.body;

      const room = await storage.getRoom(tag);
      if (!room) {
        return res.status(404).json({ message: "Room not found" });
      }

      if (!room.password) {
        return res.json({ valid: true });
      }

      const isValid = await storage.validateRoomPassword(tag, password);
      res.json({ valid: isValid });
    } catch (error) {
      console.error("Error validating room password:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });


  // Get clipboard content by tag
  app.get("/api/clip/:tag", validateRoomAccess, async (req, res) => {
    try {
      const tag = req.params.tag?.toUpperCase();

      if (!tag || tag.length !== 4 || !/^[A-Z0-9]{4}$/.test(tag)) {
        return res.status(400).json({
          message: "Invalid ClipTag. Must be 4 alphanumeric characters.",
        });
      }

      const clipboard = await storage.getClipboard(tag);

      if (!clipboard) {
        // Return empty content instead of 404 for new rooms
        return res.json({
          content: "",
          updatedAt: new Date(),
          expiresIn: {
            minutesRemaining: null,
            expiresAt: null,
          },
        });
      }

      res.json({
        content: clipboard.content,
        updatedAt: clipboard.updatedAt,
        expiresIn: getExpirationInfo(clipboard.expiresAt),
      });
    } catch (error) {
      console.error("Error fetching clipboard:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // Save or update clipboard content
  app.post("/api/clip/:tag", validateRoomAccess, async (req, res) => {
    try {
      const tag = req.params.tag?.toUpperCase();

      if (!tag || tag.length !== 4 || !/^[A-Z0-9]{4}$/.test(tag)) {
        return res.status(400).json({
          message: "Invalid ClipTag. Must be 4 alphanumeric characters.",
        });
      }

      const contentSchema = z.object({
        content: z
          .string()
          .max(10000, "Content too long. Maximum 10,000 characters."),
      });

      const { content } = contentSchema.parse(req.body);

      const clipboard = await storage.createOrUpdateClipboard({
        tag,
        content,
      });

      // Broadcast real-time update to all clients in the room
      if ((global as any).broadcastToRoom) {
        (global as any).broadcastToRoom(tag, {
          type: "clipboardUpdate",
          content: clipboard.content,
          updatedAt: clipboard.updatedAt,
        });
      }

      res.json({
        tag: clipboard.tag,
        content: clipboard.content,
        message: "Content saved successfully",
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          message: error.errors[0].message,
        });
      }
      console.error("Error saving clipboard:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // Delete clipboard content
  app.delete("/api/clip/:tag", async (req, res) => {
    try {
      const tag = req.params.tag?.toUpperCase();

      if (!tag || tag.length !== 4 || !/^[A-Z0-9]{4}$/.test(tag)) {
        return res.status(400).json({
          message: "Invalid ClipTag. Must be 4 alphanumeric characters.",
        });
      }

      await storage.deleteClipboard(tag);

      res.json({
        message: "Content deleted successfully",
      });
    } catch (error) {
      console.error("Error deleting clipboard:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // File upload route
  app.post(
    "/api/upload/:tag",
    validateRoomAccess,
    upload.single("file"),
    async (req, res) => {
      try {
        const tag = req.params.tag?.toUpperCase();

        if (!tag || tag.length !== 4 || !/^[A-Z0-9]{4}$/.test(tag)) {
          return res.status(400).json({
            message: "Invalid ClipTag. Must be 4 alphanumeric characters.",
          });
        }

        if (!req.file) {
          return res.status(400).json({
            message: "No file uploaded.",
          });
        }

        // Don't delete existing files - allow multiple files per room
        // await storage.deleteFile(tag);

        const fileMetadata = await storage.storeFile(tag, req.file);

        // Broadcast real-time update to all clients in the room
        if ((global as any).broadcastToRoom) {
          (global as any).broadcastToRoom(tag, {
            type: "fileUpload",
            fileName: fileMetadata.originalName,
            fileSize: fileMetadata.size,
            uploadedAt: fileMetadata.uploadedAt,
          });
        }

        res.json({
          message: "File uploaded successfully",
          fileId: fileMetadata.id,
          fileName: fileMetadata.originalName,
          fileSize: fileMetadata.size,
          uploadedAt: fileMetadata.uploadedAt,
        });
      } catch (error) {
        console.error("Error uploading file:", error);
        res.status(500).json({ message: "Internal server error" });
      }
    }
  );

  // Get files metadata route (multiple files per room)
  app.get("/api/files/:tag", validateRoomAccess, async (req, res) => {
    try {
      const tag = req.params.tag?.toUpperCase();

      if (!tag || tag.length !== 4 || !/^[A-Z0-9]{4}$/.test(tag)) {
        return res.status(400).json({
          message: "Invalid ClipTag. Must be 4 alphanumeric characters.",
        });
      }

      const files = await storage.getFiles(tag);

      if (!files || files.length === 0) {
        return res.json({
          files: [],
          totalFiles: 0,
          totalSize: 0,
        });
      }

      // Return file info with expiration
      const filesWithInfo = files.map((file) => {
        return {
          fileId: file.id,
          fileName: file.originalName,
          mimetype: file.mimetype,
          fileSize: file.size,
          uploadedAt: file.uploadedAt,
          ...getExpirationInfo(file.expiresAt),
        };
      });

      const totalSize = files.reduce((sum, file) => sum + file.size, 0);

      res.json({
        files: filesWithInfo,
        totalFiles: files.length,
        totalSize,
      });
    } catch (error) {
      console.error("Error fetching files metadata:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // Get single file metadata route
  app.get("/api/file/:tag/:fileId", async (req, res) => {
    try {
      const tag = req.params.tag?.toUpperCase();
      const fileId = req.params.fileId;

      if (!tag || tag.length !== 4 || !/^[A-Z0-9]{4}$/.test(tag)) {
        return res.status(400).json({
          message: "Invalid ClipTag. Must be 4 alphanumeric characters.",
        });
      }

      const files = await storage.getFiles(tag);
      const file = files.find((f) => f.id === fileId);

      if (!file) {
        return res.status(404).json({
          message: "File not found.",
        });
      }

      res.json({
        fileId: file.id,
        fileName: file.originalName,
        fileSize: file.size,
        mimetype: file.mimetype,
        uploadedAt: file.uploadedAt,
        ...getExpirationInfo(file.expiresAt),
      });
    } catch (error) {
      console.error("Error fetching file metadata:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // File download route
  app.get("/api/download/:tag/:fileId", async (req, res) => {
    try {
      const tag = req.params.tag?.toUpperCase();
      const fileId = req.params.fileId;

      if (!tag || tag.length !== 4 || !/^[A-Z0-9]{4}$/.test(tag)) {
        return res.status(400).json({
          message: "Invalid ClipTag. Must be 4 alphanumeric characters.",
        });
      }

      const files = await storage.getFiles(tag);
      const file = files.find((f) => f.id === fileId);

      if (!file) {
        return res.status(404).json({
          message: "File not found.",
        });
      }

      // Set appropriate headers for file download
      res.setHeader("Content-Type", file.mimetype);
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${file.originalName}"`
      );
      res.setHeader("Content-Length", file.size);

      // Send the file buffer
      res.send(file.buffer);

      // Do NOT auto-delete after download so users can download it multiple times if needed.
      // It will still be auto-deleted by the 15-minute cleanup interval.
    } catch (error) {
      console.error("Error downloading file:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // Delete specific file by ID
  app.delete("/api/file/:tag/:fileId", validateRoomAccess, async (req, res) => {
    try {
      const tag = req.params.tag?.toUpperCase();
      const fileId = req.params.fileId;

      if (!tag || tag.length !== 4 || !/^[A-Z0-9]{4}$/.test(tag)) {
        return res.status(400).json({
          message: "Invalid ClipTag. Must be 4 alphanumeric characters.",
        });
      }

      if (!fileId) {
        return res.status(400).json({
          message: "File ID is required.",
        });
      }

      await storage.deleteFileById(tag, fileId);

      // Broadcast real-time update to all clients in the room
      if ((global as any).broadcastToRoom) {
        (global as any).broadcastToRoom(tag, {
          type: "fileDelete",
          fileId: fileId,
        });
      }

      res.json({
        message: "File deleted successfully",
      });
    } catch (error) {
      console.error("Error deleting file:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}
