export const DEMO_ROOM = /^D-[A-F0-9]{32}$/;
export const DEMO_TTL_MS = 30 * 60_000;
export const DEMO_FILE_MIB = 10;
export const DEMO_ROOM_FILE_MIB = 20;
export const DEMO_FILE_COUNT = 6;
export const DEMO_CHANNEL = "clipme-demo/v1";
export const SAMPLE_TEXT = "Hello! This message was shared between two devices using ClipMe.";
export const SAMPLE_FILE_NAME = "clipme-sample.txt";
export const SAMPLE_FILE_TEXT = "ClipMe portfolio demo\n\nThis file was uploaded to a temporary room and downloaded from the other device.\n";
export type DemoDevice = "mobile" | "desktop";

export type DemoCommand =
  | { type: "load-sample-text" }
  | { type: "prepare-sample-file" }
  | { type: "show-text" }
  | { type: "show-files" }
  | { type: "request-status" }
  | { type: "reset-view" };

export type DemoEvent =
  | { type: "app-ready" }
  | { type: "status"; state: "connecting" | "connected" | "reconnecting" | "ended" | "unavailable"; peer: boolean }
  | { type: "peer-connected" | "peer-disconnected" | "text-sent" | "text-received" | "file-sent" | "file-received" | "transfer-failed" };
