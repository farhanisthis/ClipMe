# ClipMe portfolio integration

ClipMe owns both in-frame interfaces, the real room, synchronization, and transfers. The portfolio owns device frames, initialization, controls, and placement. Keep the two frames at 100% browser zoom.

## Deployment configuration

Set `CLIPME_DEMO_ORIGINS` on the ClipMe server to a comma-separated list of **exact portfolio origins**, such as `https://portfolio.example`. Use scheme, host and optional port, with no path or trailing slash. HTTP is accepted for loopback development origins. An empty list disables initialization and framing. Serve the two apps from distinct origins. Deploy ClipMe with HTTPS, forward `/ws` upgrades with the public Host header, and use a single backend or sticky routing with a shared session implementation. The current backend stores rooms in one process. Node.js 22+ and the standard `npm ci`, `npm run build`, `npm start` commands apply. `PORT` defaults to 5000.

## Initialize the frames

From the portfolio page, send one JSON `POST /api/demo/sessions` to the ClipMe origin for each new exhibit instance. Use `credentials: "omit"`. The response contains `id`, `expiresAt` (Unix milliseconds), `resetToken`, and `frames.mobile` and `frames.desktop`. Set both iframe sources from the same response. One call per visitor creates an isolated room. Keep the response in memory. Treat the frame URLs and reset token as capabilities. Keep them out of analytics, logs, links shared with other visitors, and persistent browser storage.

Frame URLs use `/embed/<session-id>?device=mobile|desktop&parent=<encoded-origin>#access=<device-token>`. Always use the returned URLs. The full opaque room ID is different from the short code displayed in the frame. The fragment carries each frame's access token and is excluded from HTTP requests and referrers. Both layouts respond to their actual iframe viewport. Both embed layouts use the standalone clipboard dashboard. The phone stacks the composer and clipboard and uses larger text. The laptop keeps the intro beside the composer and uses a wider clip grid.

```html
<iframe id="phone" title="ClipMe phone"
  sandbox="allow-scripts allow-same-origin allow-downloads allow-popups allow-popups-to-escape-sandbox"
  referrerpolicy="no-referrer"></iframe>
<iframe id="laptop" title="ClipMe laptop"
  sandbox="allow-scripts allow-same-origin allow-downloads allow-popups allow-popups-to-escape-sandbox"
  referrerpolicy="no-referrer"></iframe>
```

```js
const clipme = "https://clipme.example";
const frames = {
  mobile: document.querySelector("#phone"),
  desktop: document.querySelector("#laptop"),
};
const statuses = new Map();
let session;

function command(device, type) {
  frames[device].contentWindow.postMessage({ channel: "clipme-demo/v1", type, sessionId: session?.id }, clipme);
}

window.addEventListener("message", ({ origin, source, data }) => {
  if (origin !== clipme || data?.channel !== "clipme-demo/v1" || data.sessionId !== session?.id) return;
  if (data.device !== "mobile" && data.device !== "desktop") return;
  if (source !== frames[data.device].contentWindow) return;
  if (data.type === "app-ready") command(data.device, "request-status");
  if (data.type === "status") {
    statuses.set(data.device, data);
    const bothReady = ["mobile", "desktop"].every(device => {
      const status = statuses.get(device);
      return status?.state === "connected" && status.peer === true;
    });
    // Use bothReady to update the portfolio status indicator.
  }
});

async function openDemo(reset = false) {
  const base = clipme + "/api/demo/sessions";
  const replace = reset && session;
  const response = await fetch(replace ? base + "/" + session.id + "/reset" : base, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    body: JSON.stringify(replace ? { resetToken: session.resetToken } : {}),
    signal: AbortSignal.timeout(85_000),
  });
  if (replace && response.status === 404) return openDemo(false);
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("ClipMe is unavailable. Try again shortly.");
  }
  const next = await response.json();
  const urls = Object.fromEntries(Object.keys(frames).map(device => {
    const url = new URL(next.frames[device], clipme);
    if (url.origin !== clipme) throw new Error("Unexpected iframe origin.");
    return [device, url.href];
  }));
  statuses.clear();
  session = next;
  for (const [device, frame] of Object.entries(frames)) frame.src = urls[device];
}
```

Call `openDemo()` once when the exhibit is shown. Disable initialization and reset controls while a call is in flight. Render a portfolio loading message during startup and a retry button on failure. Call `openDemo(true)` to close the old session, clear its server data, disconnect its clients, and load a replacement. On an expired room or after a server restart, reset can return 404 and the example starts a new session.

## Messages

Every command contains `channel: "clipme-demo/v1"` a `type`, and `sessionId` from the bootstrap response. Every event includes the same channel and session ID plus `device: "mobile" | "desktop"`. Both sides check the exact origin and sending window. Events contain no clipboard text, filenames, or credentials.

| Command | Action |
| --- | --- |
| `load-sample-text` | Switch to Text Sharing and populate the fixed sample. The visitor presses **Share** to send. |
| `prepare-sample-file` | Switch to Files and prepare the bundled `clipme-sample.txt`. The visitor presses **Share** to upload it. |
| `show-text` / `show-files` | Switch sharing views. |
| `request-status` | Request the frame's current connection state. |
| `reset-view` | Clear that frame's draft, transfer UI and prepared sample. Session reset uses the authenticated HTTP endpoint. |

| Event | Meaning |
| --- | --- |
| `app-ready` | The iframe mounted its interface. |
| `status` | `state` is `connecting`, `connected`, `reconnecting`, `ended`, or `unavailable`. The Boolean `peer` reflects the live room count. |
| `peer-connected` / `peer-disconnected` | The other device's presence changed. |
| `text-sent` / `file-sent` | The backend accepted this frame's transfer. |
| `text-received` / `file-received` | The backend signaled a transfer from the peer. The frame fetches the actual content with its room credential. |
| `transfer-failed` | A transfer failed. See the originating frame for the error. |

The same interfaces support typing or pasting manually, choosing a local file, and downloading received files. The sample commands need no clipboard or file picker access. If a browser blocks **Copy** inside a frame, the text can be selected and copied manually. The parent should wait for both frames to acknowledge `connected` with `peer: true`. Reconnection refreshes both lists, and a replaced duplicate device connection ends.

## Security and limits

Demo IDs have 128 bits of randomness. Phone, laptop, and reset credentials have separate scopes. Standalone four-character room endpoints and ordinary rooms stay separate from these sessions. ClipMe sets `frame-ancestors` to the configured parent for an embed URL. Bootstrap and reset use exact-origin CORS and bounded rate limits. Room writes are rate-limited. Demos expire after 30 minutes and text and files after at most 15 minutes. Demos have separate upload concurrency and temporary file capacity, with 10 MiB per file, 20 MiB per room, and six files per room. Demo data lives in memory and goes away on reset, expiration, or server restart. Any copies saved to a device remain under that device's control.

The iframe sandbox permits scripts, requests to ClipMe's own origin and user-triggered downloads and external links. It grants no clipboard-read, camera, microphone or geolocation permissions. The portfolio should allow the ClipMe origin in its own `frame-src` and `connect-src` policies.

## Local preview and regression tests

Build with `npm run build`. Start ClipMe with `NODE_ENV=production`, `PORT=5178`, and `CLIPME_DEMO_ORIGINS=http://127.0.0.1:5180`. In a second terminal run `npm run demo:portfolio` and open `http://127.0.0.1:5180`. The preview uses two cross-origin, sandboxed frames and the same integration interface described above.

Run `npx playwright install chromium` once, then `npm run test:embed`. This runs both local servers at those ports. Set `CLIPME_TEST_ARTIFACTS` to an output folder to retain video alongside test screenshots. Tests use 100% browser zoom, check eight iframe sizes, verify actual downloaded bytes, exercise reset and reconnect, check independent visitor sessions, and smoke-test the standalone room.

An existing Render endpoint responded with HTTP 200 in 0.40 seconds during a read-only check on December 6, 2026. That timing does not establish a cold-start baseline or the service's compute tier. Render documents that free web services sleep after 15 minutes of inactivity and usually take about one minute to wake. Keep an explicit initialization state and retry in the portfolio, and check the actual hosting plan before review. [Render idle behavior](https://render.com/docs/free#spinning-down-on-idle)

## Portfolio Codex handoff

Integrate ClipMe's documented embedded demo into the portfolio device frames. Create one session per exhibit instance and load the returned phone and laptop URLs. Use the sandbox and exact-origin message checks in this guide. Wire the toolbar to prepare samples, switch views, and reset. Display real connection state from both frames. Let visitors use ClipMe's own Sync and Send sample file buttons. Check the exhibit at 100% zoom with the target frame sizes. Keep deployment for the review step.
