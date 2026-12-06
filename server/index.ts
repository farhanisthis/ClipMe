import express, { type ErrorRequestHandler } from "express";
import { createServer } from "node:http";
import multer from "multer";
import { WebSocket, WebSocketServer } from "ws";
import { ZodError } from "zod";
import type { Room } from "@shared/schema";
import { MAX_FILE_MIB, ROOM_TAG, type RoomEvent } from "@shared/room";
import { DEMO_ROOM, type DemoDevice } from "@shared/demo";
import { cleanupDemos, demoDevice, registerDemo } from "./demo";
import { canEnterRoom } from "./room-access";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";
import { storage, StorageError } from "./storage";

const app = express();
const server = createServer({ requestTimeout: 120_000 }, app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
const roomConnections = new Map<string, Set<WebSocket>>();
const socketRooms = new Map<WebSocket, Room>();
const socketDevices = new WeakMap<WebSocket, DemoDevice>();
const awaitingPong = new Set<WebSocket>();

app.use("/api", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  res.set("X-Content-Type-Options", "nosniff");
  next();
});
app.use(express.json({ limit: "64kb" }));
app.use(express.urlencoded({ extended: false, limit: "64kb" }));

function broadcast(room: Room, event: RoomEvent) {
  const message = JSON.stringify(event);
  roomConnections.get(room.id)?.forEach(socket => {
    if (socket.readyState === WebSocket.OPEN) socket.send(message);
  });
}

function closeRoom(room: Room) {
  const sockets = roomConnections.get(room.id);
  roomConnections.delete(room.id);
  sockets?.forEach(socket => {
    socketRooms.delete(socket);
    socket.close(4404, "Room closed");
  });
}

registerDemo(app, closeRoom);
registerRoutes(app, broadcast, closeRoom);
app.use("/api", (_req, res) => res.status(404).json({ message: "API route not found." }));

server.on("upgrade", (request, socket, head) => {
  if (request.url !== "/ws") return;
  const origin = request.headers.origin;
  let sameHost = true;
  if (origin) {
    try {
      sameHost = new URL(origin).host === request.headers.host;
    } catch {
      sameHost = false;
    }
  }
  if (!sameHost || wss.clients.size >= 512) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(request, socket, head, ws => wss.emit("connection", ws));
});

wss.on("connection", ws => {
  let joining = false;
  const joinDeadline = setTimeout(() => ws.close(1008, "Join required"), 5000);
  ws.on("error", () => ws.terminate());
  ws.on("pong", () => awaitingPong.delete(ws));

  ws.on("message", async (message, isBinary) => {
    if (joining || isBinary) return;
    joining = true;
    try {
      const data = JSON.parse(message.toString());
      const tag = typeof data?.room === "string" ? data.room.toUpperCase() : "";
      if (data?.type !== "join" || (!ROOM_TAG.test(tag) && !DEMO_ROOM.test(tag))) {
        ws.close(1008, "Invalid room");
        return;
      }
      const room = await storage.getRoom(tag);
      if (!room) {
        ws.close(4404, "Room closed");
        return;
      }
      const actor = demoDevice(room, data.accessToken);
      if (DEMO_ROOM.test(tag) ? !actor : !canEnterRoom(room, data.accessToken)) {
        ws.close(4401, "Room password required");
        return;
      }
      if (ws.readyState !== WebSocket.OPEN) return;
      const sockets = roomConnections.get(room.id) ?? new Set<WebSocket>();
      if (actor) {
        sockets.forEach(previous => {
          if (socketDevices.get(previous) !== actor) return;
          sockets.delete(previous);
          socketRooms.delete(previous);
          previous.close(4410, "Device replaced");
        });
        socketDevices.set(ws, actor);
      }
      if (sockets.size >= (room.maxUsers ?? 10)) {
        ws.close(4409, "Room is full");
        return;
      }
      clearTimeout(joinDeadline);
      sockets.add(ws);
      roomConnections.set(room.id, sockets);
      socketRooms.set(ws, room);
      ws.send(JSON.stringify({ type: "joined", count: sockets.size } satisfies RoomEvent));
      broadcast(room, { type: "userCount", count: sockets.size });
    } catch {
      ws.close(1008, "Invalid room message");
    }
  });

  ws.on("close", () => {
    clearTimeout(joinDeadline);
    awaitingPong.delete(ws);
    const room = socketRooms.get(ws);
    socketRooms.delete(ws);
    if (!room) return;
    const sockets = roomConnections.get(room.id);
    if (!sockets) return;
    sockets.delete(ws);
    if (!sockets.size) roomConnections.delete(room.id);
    else broadcast(room, { type: "userCount", count: sockets.size });
  });
});

const heartbeat = setInterval(() => {
  wss.clients.forEach(socket => {
    if (awaitingPong.has(socket)) {
      socket.terminate();
    } else if (socket.readyState === WebSocket.OPEN) {
      awaitingPong.add(socket);
      socket.ping();
    }
  });
  new Set(socketRooms.values()).forEach(room => {
    void storage.getRoom(room.tag).then(current => {
      if (current?.id !== room.id) closeRoom(room);
    });
  });
}, 20_000);

const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof StorageError) {
    res.status(error.status).json({ message: error.message });
  } else if (error instanceof ZodError) {
    res.status(400).json({ message: error.issues[0].message });
  } else if (error instanceof multer.MulterError) {
    const oversized = error.code === "LIMIT_FILE_SIZE";
    res.status(oversized ? 413 : 400).json({
      message: oversized ? "Choose a file up to " + MAX_FILE_MIB + " MB." : "Upload one file at a time.",
    });
  } else if (error.status === 400 || error.status === 413) {
    res.status(error.status).json({ message: error.status === 413 ? "Request is too large." : "Invalid request." });
  } else {
    log("Request failed with an internal error.");
    res.status(500).json({ message: "Internal server error." });
  }
};
app.use(errorHandler);

async function start() {
  if (app.get("env") === "development") await setupVite(app, server);
  else serveStatic(app);

  const port = Number(process.env.PORT ?? 5000);
  server.listen(port, () => log("serving on port " + port));

  const cleanup = setInterval(() => {
    storage.cleanup();
    cleanupDemos();
  }, 20_000);
  function shutdown() {
    clearInterval(cleanup);
    clearInterval(heartbeat);
    wss.clients.forEach(ws => ws.terminate());
    wss.close();
    storage.destroy();
    server.close();
  }

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
void start();
