import { DEMO_FILE_COUNT } from "@shared/demo";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import { CONTENT_TTL_MS, MAX_FILE_MIB, MEBIBYTE } from "@shared/room";
import { acceptsRoomToken, canEnterRoom, issueRoomToken } from "./room-access";
import { MemStorage } from "./storage";

function upload(size: number): Express.Multer.File {
  return {
    fieldname: "file",
    originalname: "sample.txt",
    mimetype: "text/plain",
    encoding: "7bit",
    size,
    buffer: Buffer.from("sample"),
    stream: Readable.from([]),
    destination: "",
    filename: "",
    path: "",
  };
}

test("room access and owner permissions are scoped to the individual room", async () => {
  const storage = new MemStorage();
  const locked = await storage.createRoom({ tag: "LOCK", isLocked: true, password: "test password" });
  const second = await storage.createRoom({ tag: "NEXT", isLocked: true, password: "test password" });
  const open = await storage.createRoom({ tag: "OPEN", isLocked: false });
  const access = issueRoomToken(locked, "access");
  const owner = issueRoomToken(locked, "manage");

  assert.equal(canEnterRoom(open, undefined), true);
  assert.equal(canEnterRoom(locked, undefined), false);
  assert.equal(canEnterRoom(locked, access), true);
  assert.equal(canEnterRoom(second, access), false);
  assert.equal(canEnterRoom(locked, owner), false);
  assert.equal(acceptsRoomToken(locked, "manage", owner), true);
  assert.equal(acceptsRoomToken(locked, "manage", access), false);
  await assert.rejects(storage.createRoom({ tag: "LOCK" }), { status: 409 });
});

test("content and files expire on read before the periodic cleanup", async t => {
  const storage = new MemStorage();
  const clock = t.mock.method(Date, "now", () => 1_000_000);
  await storage.createOrUpdateClipboard({ tag: "TIME", content: "hello" });
  await storage.storeFile("TIME", upload(6));

  clock.mock.mockImplementation(() => 1_000_000 + CONTENT_TTL_MS - 1);
  assert.equal((await storage.getClipboard("TIME"))?.content, "hello");
  assert.equal((await storage.getFiles("TIME")).length, 1);
  clock.mock.mockImplementation(() => 1_000_000 + CONTENT_TTL_MS);
  assert.equal(await storage.getClipboard("TIME"), undefined);
  assert.deepEqual(await storage.getFiles("TIME"), []);
});

test("room file quota is enforced across concurrent uploads", async () => {
  const storage = new MemStorage();
  const limit = MAX_FILE_MIB * MEBIBYTE;
  const results = await Promise.allSettled(
    Array.from({ length: 4 }, () => storage.storeFile("FILE", upload(limit))),
  );
  assert.equal(results.filter(result => result.status === "fulfilled").length, 3);
  assert.equal((await storage.getFiles("FILE")).length, 3);
  await assert.rejects(storage.storeFile("NEXT", upload(limit + 1)), { status: 413 });
  const [first] = await storage.getFiles("FILE");
  await storage.deleteFileById("FILE", first.id);
  await storage.storeFile("FILE", upload(limit));
});

test("renaming and deleting rooms moves or removes their shared data", async () => {
  const storage = new MemStorage();
  const before = await storage.createRoom({ tag: "INIT" });
  await storage.createOrUpdateClipboard({ tag: "INIT", content: "test" });
  const file = await storage.storeFile("INIT", upload(6));
  const after = await storage.renameRoom("INIT", "MOVE");

  assert.equal(after.id, before.id);
  assert.equal(await storage.getClipboard("INIT"), undefined);
  assert.deepEqual(await storage.getFiles("INIT"), []);
  assert.equal((await storage.getClipboard("MOVE"))?.content, "test");
  assert.equal((await storage.getFile("MOVE"))?.id, file.id);

  await storage.deleteRoom("MOVE");
  assert.equal(await storage.getRoom("MOVE"), undefined);
  assert.equal(await storage.getClipboard("MOVE"), undefined);
  assert.deepEqual(await storage.getFiles("MOVE"), []);
});

test("an expired room cannot be reused with old access tokens or shared data", async t => {
  const storage = new MemStorage();
  const clock = t.mock.method(Date, "now", () => 1_000_000);
  const previous = await storage.createRoom({ tag: "AGED", expiresAt: new Date(1_000_001) });
  await storage.createOrUpdateClipboard({ tag: "AGED", content: "old clip" });
  await storage.storeFile("AGED", upload(6));

  clock.mock.mockImplementation(() => 1_000_001);
  const next = await storage.createRoom({ tag: "AGED" });
  assert.notEqual(previous.id, next.id);
  assert.equal(acceptsRoomToken(next, "access", issueRoomToken(previous, "access")), false);
  assert.equal(await storage.getClipboard("AGED"), undefined);
  assert.deepEqual(await storage.getFiles("AGED"), []);
});

test("demo transfers respect isolated quotas and end when the session expires", async t => {
  const storage = new MemStorage();
  const tag = "D-" + "A".repeat(32);
  const now = t.mock.method(Date, "now", () => 1_000_000);
  const expiresAt = new Date(1_060_000);
  await storage.createRoom({ tag, isLocked: true, expiresAt });
  const clip = await storage.createOrUpdateClipboard({ tag, content: "Demo clip" });
  assert.equal(clip.expiresAt?.getTime(), expiresAt.getTime());

  for (let i = 0; i < DEMO_FILE_COUNT; i++) {
    const file = await storage.storeFile(tag, upload(4));
    assert.equal(file.expiresAt.getTime(), expiresAt.getTime());
  }
  await assert.rejects(storage.storeFile(tag, upload(4)), { status: 413 });
  await storage.storeFile("LIVE", upload(4));

  now.mock.mockImplementation(() => expiresAt.getTime());
  storage.cleanup();
  assert.equal(await storage.getRoom(tag), undefined);
  assert.equal(await storage.getClipboard(tag), undefined);
  assert.deepEqual(await storage.getFiles(tag), []);
  assert.equal((await storage.getFiles("LIVE")).length, 1);
});
