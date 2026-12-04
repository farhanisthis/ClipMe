# ClipMe

ClipMe is a web app for sharing clipboard text and files across devices. It was created by Farhan Ali.

## Run locally

Use Node.js 22 or later.

```sh
npm ci
npm run dev
```

Open [localhost:5000](http://localhost:5000). Run `npm run check` to type-check the app and `npm test` to run the regression tests.

To run the production build:

```sh
npm run build
npm start
```

The server uses port 5000 by default and accepts a `PORT` environment variable. For deployment, serve through HTTPS and forward WebSocket upgrades on `/ws` with the public host header. Use a single server instance because room state lives in that process.

## Share across devices

1. Create a room or enter its four-character code. A password is required to enter a locked room.
2. Select **Share room** to copy a link or show a QR code. On a second device, open the link, scan with the device's camera, or enter the room code.
3. Send text from **Clipboard** or upload a file from **Files**. Clips and files expire 15 minutes after they are shared.

File limits are 20 MB per file, 60 MB per room, and 20 files per room. In the Clipboard tab, earlier clips seen by the current tab are shown until their expiry or until the room clipboard is cleared.

## Privacy and room access

Use a password for sensitive content. Anyone who knows the code can enter an open room. In production, HTTPS and WSS protect content in transit. The server can read shared content and holds it in memory for delivery. Browser tabs remove expired entries from the app. Files saved to a device and text copied to a system clipboard remain under that device's control.

A room is retained for up to 24 hours. Restarting the server clears all room data. Room creation returns an owner token to API clients. Use the `x-room-owner` request header to rename or remove that room. The password validation endpoint issues a room access token accepted in the `x-room-access` header and by the live room connection.

## Stack

React, TypeScript, Tailwind CSS, Radix UI, Express, WebSockets, Vite, and esbuild.
