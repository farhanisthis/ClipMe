import { readFile } from "node:fs/promises";
import { expect, test, type FrameLocator, type Page, type WebSocketRoute } from "@playwright/test";
import { DEMO_FILE_MIB, SAMPLE_FILE_NAME, SAMPLE_FILE_TEXT, SAMPLE_TEXT } from "../shared/demo";

const app = "http://127.0.0.1:5178";
const portfolio = "http://127.0.0.1:5180";

function clients(page: Page) {
  return { phone: page.frameLocator("#mobile"), laptop: page.frameLocator("#desktop") };
}

async function connected(page: Page) {
  await expect(page.locator("#state")).toHaveText("Both devices connected");
}

async function sendText(frame: FrameLocator, text: string) {
  await frame.getByRole("textbox", { name: "Text to share" }).fill(text);
  await frame.getByRole("button", { name: "Share", exact: true }).click();
}

async function downloadSample(page: Page, frame: Pick<FrameLocator, "getByRole">) {
  const download = page.waitForEvent("download");
  await frame.getByRole("button", { name: "Download " + SAMPLE_FILE_NAME }).first().click();
  const item = await download;
  const path = await item.path();
  expect(item.suggestedFilename()).toBe(SAMPLE_FILE_NAME);
  expect(path && await readFile(path, "utf8")).toBe(SAMPLE_FILE_TEXT);
}

test("live transfer, sample preparation, reconnection, reset and visitor isolation", async ({ page, browser, request }, info) => {
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket("**/ws", socket => {
    socket.connectToServer();
    sockets.push(socket);
  });
  await page.goto("/");
  await connected(page);
  const { phone, laptop } = clients(page);

  await page.getByRole("button", { name: "Load sample text" }).click();
  await expect(phone.getByRole("textbox", { name: "Text to share" })).toHaveValue(SAMPLE_TEXT);
  await expect(laptop.getByText(SAMPLE_TEXT, { exact: true })).toHaveCount(0);
  const phoneComposer = phone.locator(".dash-composer");
  const clipboardOffset = () => phoneComposer.evaluate(form => ({
    composerHeight: Math.round(form.getBoundingClientRect().height),
    clipboardTop: Math.round(document.querySelector(".dash-shared")!.getBoundingClientRect().top + scrollY),
    shareWidth: Math.round(form.querySelector(".dash-primary")!.getBoundingClientRect().width),
  }));
  const beforeText = await clipboardOffset();
  let releaseSend!: () => void;
  const holdSend = new Promise<void>(resolve => { releaseSend = resolve; });
  await page.route("**/api/clip/*", async route => {
    if (route.request().method() === "POST") await holdSend;
    await route.continue();
  });
  try {
    await phone.getByRole("button", { name: "Share", exact: true }).click();
    await expect(phone.getByRole("button", { name: "Sending…" })).toBeDisabled();
    expect(await clipboardOffset()).toEqual(beforeText);
    await expect(laptop.getByText(SAMPLE_TEXT, { exact: true })).toHaveCount(0);
  } finally {
    releaseSend();
  }
  await expect(phone.locator(".dash-primary")).toHaveAttribute("data-confirmed", "true");
  expect(await clipboardOffset()).toEqual(beforeText);
  await expect(laptop.getByRole("region", { name: "Shared Clipboard" }).getByText(SAMPLE_TEXT, { exact: true })).toBeVisible();
  await expect(laptop.getByText("New text received", { exact: true })).toBeVisible();
  const arrival = laptop.getByRole("article").filter({ hasText: SAMPLE_TEXT });
  await expect(arrival).toHaveAttribute("data-arrival", "true");
  await expect(arrival.getByRole("button", { name: "Copy text clip" })).toBeVisible();
  await expect(arrival.getByText(/\d{2}:\d{2} left/)).toBeVisible();
  await expect(arrival.locator(".dash-lifetime")).toHaveCount(0);
  expect(await arrival.evaluate(card => getComputedStyle(card).animationName)).toBe("dash-arrival");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await arrival.evaluate(card => getComputedStyle(card).animationName)).toBe("none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await laptop.getByRole("button", { name: "Search clipboard" }).click();
  await laptop.getByRole("textbox", { name: "Search shared clips" }).fill("missing");
  await expect(laptop.getByText("No clips match this view.")).toBeVisible();
  await laptop.getByRole("button", { name: "Search clipboard" }).click();
  await laptop.getByRole("button", { name: "List view" }).click();
  await expect(laptop.locator(".dash-collection")).toHaveAttribute("data-layout", "list");
  await laptop.getByRole("button", { name: "Grid view" }).click();

  await sendText(laptop, "A real reply from the laptop.");
  await expect(phone.getByText("A real reply from the laptop.", { exact: true })).toBeVisible();
  await expect(phone.getByText(SAMPLE_TEXT, { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("text-on-phone-and-laptop.png") });

  await page.getByRole("button", { name: "Prepare sample file" }).click();
  const phoneSend = phone.getByRole("button", { name: "Share", exact: true });
  const laptopDownload = laptop.getByRole("button", { name: "Download " + SAMPLE_FILE_NAME });
  await expect(phone.getByText(SAMPLE_FILE_NAME, { exact: true })).toBeVisible();
  await expect(phoneSend).toBeEnabled();
  await laptop.getByRole("group", { name: "Filter clips" }).getByRole("button", { name: "Files", exact: true }).click();
  await expect(laptopDownload).toHaveCount(0);
  const beforeFile = await clipboardOffset();
  let releaseUpload!: () => void;
  const holdUpload = new Promise<void>(resolve => { releaseUpload = resolve; });
  await page.route("**/api/upload/*", async route => {
    await holdUpload;
    await route.continue();
  });
  try {
    await phoneSend.click();
    await expect(phone.getByRole("button", { name: "Uploading…" })).toBeDisabled();
    await expect(phone.getByRole("progressbar", { name: "Transfer progress" })).toBeVisible();
    expect(await clipboardOffset()).toEqual(beforeFile);
  } finally {
    releaseUpload();
  }
  await expect(laptopDownload).toHaveCount(1);
  await expect(phone.getByRole("button", { name: "Remove attachment" })).toHaveCount(0);
  expect(await clipboardOffset()).toEqual(beforeFile);
  await expect(laptop.getByRole("article").filter({ has: laptopDownload })).toHaveAttribute("data-arrival", "true");
  await downloadSample(page, laptop);

  await page.getByLabel("Device").selectOption("desktop");
  await page.getByRole("button", { name: "Prepare sample file" }).click();
  await expect(laptop.getByText(SAMPLE_FILE_NAME, { exact: true }).first()).toBeVisible();
  await laptop.getByRole("button", { name: "Share", exact: true }).click();
  await expect(phone.getByRole("button", { name: "Download " + SAMPLE_FILE_NAME })).toHaveCount(2);
  await downloadSample(page, phone);
  await page.screenshot({ path: info.outputPath("files-on-phone-and-laptop.png") });

  const second = await browser.newPage();
  try {
    await second.goto(portfolio);
    await connected(second);
    const firstSource = await page.locator("#mobile").getAttribute("src");
    const secondSource = await second.locator("#mobile").getAttribute("src");
    expect(new URL(firstSource!).pathname).not.toBe(new URL(secondSource!).pathname);
    await expect(clients(second).phone.getByText("A real reply from the laptop.", { exact: true })).toHaveCount(0);
    await expect(clients(second).phone.getByRole("button", { name: "Download " + SAMPLE_FILE_NAME })).toHaveCount(0);
    await expect(clients(second).phone.getByRole("heading", { name: "Nothing here yet" })).toBeVisible();
  } finally {
    await second.close();
  }

  expect(sockets).toHaveLength(2);
  await sockets[0].close({ code: 1012, reason: "Test reconnect" });
  await expect.poll(() => sockets.length).toBe(3);
  await connected(page);
  await phone.getByRole("button", { name: "All Clips" }).click();
  await laptop.getByRole("button", { name: "All Clips" }).click();
  await sendText(phone, "Delivered after reconnect.");
  await expect(laptop.getByText("Delivered after reconnect.", { exact: true })).toBeVisible();

  const oldFrame = new URL((await page.locator("#mobile").getAttribute("src"))!);
  const oldPath = oldFrame.pathname;
  await page.getByRole("button", { name: "Reset demo" }).click();
  await expect.poll(async () => new URL((await page.locator("#mobile").getAttribute("src"))!).pathname).not.toBe(oldPath);
  await connected(page);
  const oldToken = new URLSearchParams(oldFrame.hash.slice(1)).get("access")!;
  expect((await request.get(app + oldPath.replace("/embed/", "/api/clip/"), { headers: { "x-room-access": oldToken } })).status()).toBe(404);
  await expect(clients(page).phone.getByText("Delivered after reconnect.", { exact: true })).toHaveCount(0);
  await expect(clients(page).laptop.getByRole("button", { name: "Download " + SAMPLE_FILE_NAME })).toHaveCount(0);
  await expect(clients(page).laptop.getByRole("heading", { name: "Nothing here yet" })).toBeVisible();
});

test("portfolio iframe sizes keep sender and recent content accessible", async ({ page }, info) => {
  await page.goto("/");
  await connected(page);
  const { phone, laptop } = clients(page);
  await page.locator("#desktop").evaluate(iframe => {
    iframe.setAttribute("width", "702");
    iframe.setAttribute("height", "420");
  });
  for (const frame of [phone, laptop]) {
    await expect(frame.locator("html")).toHaveClass("light");
    await expect(frame.getByRole("heading", { name: "Your Clipboard" })).toBeVisible();
    await expect(frame.getByRole("heading", { name: "Nothing here yet" })).toBeVisible();
    const paste = frame.getByRole("button", { name: "Paste", exact: true });
    const attach = frame.getByRole("button", { name: "Attach file", exact: true });
    await expect(paste).toBeEnabled();
    await expect(attach).toBeEnabled();
    const pasteBox = (await paste.boundingBox())!;
    const attachBox = (await attach.boundingBox())!;
    expect(attachBox.x + attachBox.width).toBeLessThan(pasteBox.x);
    expect(attachBox.y).toBeCloseTo(pasteBox.y);
    await expect(frame.getByRole("group", { name: "Compose" })).toHaveCount(0);
  }
  const emptyComposer = (await laptop.locator(".dash-composer").boundingBox())!;
  const emptyClipboard = (await laptop.locator(".dash-shared").boundingBox())!;
  expect(emptyComposer.y).toBeCloseTo(emptyClipboard.y);
  expect(emptyComposer.height).toBeCloseTo(emptyClipboard.height);
  await page.locator("#desktop").screenshot({ path: info.outputPath("desktop-702x420-empty.png") });
  await sendText(phone, "Preview text from the phone.");
  await expect(laptop.getByText("Preview text from the phone.", { exact: true })).toBeVisible();
  const sizes = [
    ["mobile", 214, 440], ["mobile", 280, 560], ["mobile", 320, 640], ["mobile", 360, 720], ["mobile", 390, 844],
    ["desktop", 480, 400], ["desktop", 640, 400], ["desktop", 800, 500], ["desktop", 960, 600], ["desktop", 1120, 700],
  ] as const;
  for (const [id, width, height] of sizes) {
    const iframe = page.locator("#" + id);
    await iframe.evaluate((node, size) => {
      node.setAttribute("width", String(size.width));
      node.setAttribute("height", String(size.height));
    }, { width, height });
    const frame = page.frameLocator("#" + id);
    if (width === 214) {
      await expect(frame.getByRole("status").filter({ hasText: "Connected" })).toBeVisible();
      await page.getByRole("button", { name: "Load sample text" }).click();
      const draft = frame.getByRole("textbox", { name: "Text to share" });
      await expect(draft).toHaveValue(SAMPLE_TEXT);
      expect(await draft.evaluate(element => getComputedStyle(element).fontSize)).toBe("17px");
      expect(await draft.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
      await expect(frame.getByRole("button", { name: "Share room" })).toBeVisible();
      await expect(frame.getByRole("button", { name: "Toggle theme" })).toBeVisible();
      await expect(frame.getByRole("button", { name: "Search clipboard" })).toBeVisible();
      await expect(frame.getByRole("button", { name: "List view" })).toBeVisible();
      const fit = await frame.locator(".room-dashboard").evaluate(root => ({
        zoom: Number(getComputedStyle(root).zoom),
        toolbarBottom: root.querySelector(".dash-view-tools")!.getBoundingClientRect().bottom,
        headingTop: root.querySelector(".dash-shared h2")!.getBoundingClientRect().top,
        filtersTop: root.querySelector(".dash-filters")!.getBoundingClientRect().top,
        firstClipBottom: root.querySelector(".dash-card")!.getBoundingClientRect().bottom,
      }));
      expect(fit.zoom).toBeLessThan(1);
      expect(fit.toolbarBottom).toBeLessThan(height);
      expect(fit.headingTop).toBeLessThan(fit.toolbarBottom);
      expect(fit.toolbarBottom).toBeLessThanOrEqual(fit.filtersTop);
      expect(fit.firstClipBottom).toBeLessThan(height);
    }
    const layout = await frame.locator(".room-dashboard").evaluate(root => {
      const send = root.querySelector(".dash-primary")!.getBoundingClientRect();
      const composer = root.querySelector(".dash-hero")!.getBoundingClientRect();
      const recent = root.querySelector(".dash-shared")!.getBoundingClientRect();
      const firstClip = root.querySelector(".dash-card")!.getBoundingClientRect();
      const footer = root.querySelector(".dash-footer")!.getBoundingClientRect();
      return { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth,
        scrollbarWidth: getComputedStyle(document.documentElement).scrollbarWidth,
        sendBottom: send.bottom, firstClipBottom: firstClip.bottom, footerBottom: footer.bottom,
        composer: composer.toJSON(), recent: recent.toJSON() };
    });
    expect(layout.width).toBe(width);
    expect(layout.height).toBe(height);
    expect(layout.documentWidth).toBeLessThanOrEqual(width);
    expect(layout.scrollbarWidth).toBe("none");
    expect(layout.sendBottom).toBeLessThan(height);
    expect(layout.recent.top).toBeLessThan(height - 50);
    if (id === "desktop" && width >= 560) {
      expect(layout.recent.top).toBeCloseTo(layout.composer.top);
      expect(layout.recent.width).toBeCloseTo(layout.composer.width);
      expect(layout.recent.bottom).toBeCloseTo(layout.composer.bottom);
      expect(layout.recent.left).toBeGreaterThan(layout.composer.right);
      expect(layout.firstClipBottom).toBeLessThan(layout.recent.bottom);
      expect(layout.footerBottom).toBeCloseTo(height - 15);
    } else {
      expect(layout.recent.top).toBeGreaterThan(layout.sendBottom);
    }
    if (width === 214 || width === 280 || width === 390 || width === 640 || width === 960) {
      await iframe.screenshot({ path: info.outputPath(id + "-" + width + "x" + height + ".png") });
    }
  }
  await page.locator("#mobile").evaluate(iframe => iframe.setAttribute("height", "240"));
  await phone.locator(".room-dashboard").evaluate(() => window.scrollTo(0, 100));
  await expect.poll(() => phone.locator(".room-dashboard").evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.locator("#desktop").evaluate(iframe => {
    iframe.setAttribute("width", "640");
    iframe.setAttribute("height", "400");
  });
  for (const text of ["Another clip.", "A third clip.", "A fourth clip."]) {
    await sendText(phone, text);
    await expect(laptop.getByText(text, { exact: true })).toBeVisible();
  }
  const history = laptop.locator(".dash-collection");
  await history.evaluate(panel => panel.scrollTo(0, 100));
  await expect.poll(() => history.evaluate(panel => panel.scrollTop)).toBeGreaterThan(0);
  expect(await history.evaluate(() => window.scrollY)).toBe(0);
});

test("standalone dashboard shares and filters real clips", async ({ page, browser }, info) => {
  await page.goto(app);
  await expect(page.getByRole("group", { name: "Enter your 4-character ClipTag" })).toBeVisible();
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, "0");
  const url = app + "/room/" + tag;
  await page.goto(url);
  const remote = await browser.newPage();
  try {
    await remote.goto(url);
    const grid = page.getByRole("region", { name: "Shared Clipboard" });
    const remoteGrid = remote.getByRole("region", { name: "Shared Clipboard" });
    const draft = page.getByRole("textbox", { name: "Text to share" });
    const share = page.getByRole("button", { name: "Share", exact: true });
    await expect(grid.getByRole("heading", { name: "Nothing here yet" })).toBeVisible();
    await page.setViewportSize({ width: 1821, height: 864 });
    await page.screenshot({ path: info.outputPath("clipme-light-empty.png") });
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: app });
    await page.evaluate(() => navigator.clipboard.writeText("Pasted without sending"));
    await page.getByRole("button", { name: "Paste", exact: true }).click();
    await expect(draft).toHaveValue("Pasted without sending");
    await expect(remoteGrid.getByText("Pasted without sending")).toHaveCount(0);
    for (const text of ["Meeting at 5 PM. Bring the presentation.", "https://github.com/farhanisthis/clipme", "Hello from my laptop!"]) {
      await draft.fill(text);
      await share.click();
      await expect(remoteGrid.getByText(text.replace("https://", ""), { exact: true })).toBeVisible();
    }
    await remote.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: app });
    const receivedText = remoteGrid.getByRole("article").filter({ hasText: "Hello from my laptop!" });
    await receivedText.getByRole("button", { name: "Copy text clip" }).click();
    await expect.poll(() => remote.evaluate(() => navigator.clipboard.readText())).toBe("Hello from my laptop!");
    await grid.getByRole("button", { name: "Links", exact: true }).click();
    await expect(grid.getByRole("link", { name: "github.com/farhanisthis/clipme" })).toHaveAttribute("href", "https://github.com/farhanisthis/clipme");
    await expect(grid.getByText("Hello from my laptop!")).toHaveCount(0);
    await grid.getByRole("button", { name: "All Clips" }).click();
    await grid.getByRole("button", { name: "Search clipboard" }).click();
    await grid.getByRole("textbox", { name: "Search shared clips" }).fill("meeting");
    await expect(grid.getByRole("article")).toHaveCount(1);
    await grid.getByRole("button", { name: "Search clipboard" }).click();
    await grid.getByRole("button", { name: "List view" }).click();
    await expect(grid.locator(".dash-collection")).toHaveAttribute("data-layout", "list");
    await grid.getByRole("button", { name: "Grid view" }).click();

    const attach = page.getByRole("button", { name: "Attach file", exact: true });
    const [filePicker] = await Promise.all([page.waitForEvent("filechooser"), attach.click()]);
    await filePicker.setFiles({ name: SAMPLE_FILE_NAME, mimeType: "text/plain", buffer: Buffer.from(SAMPLE_FILE_TEXT) });
    await expect(remoteGrid.getByRole("button", { name: "Download " + SAMPLE_FILE_NAME })).toHaveCount(0);
    await share.click();
    await downloadSample(remote, remote);
    const pixel = await readFile(new URL("../client/public/logo.png", import.meta.url));
    const [imagePicker] = await Promise.all([page.waitForEvent("filechooser"), attach.click()]);
    await imagePicker.setFiles({ name: "preview.png", mimeType: "image/png", buffer: pixel });
    await share.click();
    await grid.getByRole("button", { name: "Images", exact: true }).click();
    const preview = grid.getByRole("img", { name: "preview.png" });
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await grid.getByRole("button", { name: "All Clips" }).click();
    await expect(page.getByText("File shared with the room.")).toHaveCount(0, { timeout: 12_000 });
    await page.screenshot({ path: info.outputPath("clipme-standalone-dashboard.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.locator(".room-dashboard").evaluate(root => root.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: info.outputPath("clipme-standalone-mobile.png"), fullPage: true });
  } finally {
    await remote.close();
  }
});

test("bootstrap, framing and room capabilities are scoped", async ({ request }) => {
  const start = app + "/api/demo/sessions";
  const create = (origin: string) => request.post(start, { headers: { Origin: origin }, data: {} });
  expect((await create("https://unconfigured.example")).status()).toBe(403);
  const initialized = await create(portfolio);
  expect(initialized.status()).toBe(201);
  const session = await initialized.json();
  expect(initialized.headers()["access-control-allow-origin"]).toBe(portfolio);
  const frame = new URL(session.frames.mobile, app);
  const access = new URLSearchParams(frame.hash.slice(1)).get("access")!;
  const clip = app + "/api/clip/" + session.id;
  expect((await request.get(frame.href)).headers()["content-security-policy"]).toBe("frame-ancestors " + portfolio);
  expect((await request.get(app)).headers()["content-security-policy"]).toBe("frame-ancestors 'none'");
  expect((await request.get(clip)).status()).toBe(401);
  expect((await request.get(clip, { headers: { "x-room-access": access } })).status()).toBe(200);
  const other = await (await create(portfolio)).json();
  expect((await request.get(app + "/api/clip/" + other.id, { headers: { "x-room-access": access } })).status()).toBe(401);
  expect((await request.post(start + "/" + session.id + "/reset", { headers: { Origin: portfolio }, data: { resetToken: access } })).status()).toBe(403);
  const maxBytes = DEMO_FILE_MIB * 1024 * 1024;
  const upload = (size: number) => request.post(app + "/api/upload/" + session.id, {
    headers: { "x-room-access": access },
    multipart: { file: { name: "boundary.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(size) } },
  });
  expect((await upload(maxBytes + 1)).status()).toBe(413);
  for (let i = 0; i < 2; i++) {
    const accepted = await upload(maxBytes);
    expect(accepted.status()).toBe(200);
    expect((await accepted.json()).fileSize).toBe(maxBytes);
  }
  const overRoomQuota = await upload(1);
  expect(overRoomQuota.status()).toBe(413);
  expect((await overRoomQuota.json()).message).toContain("Room file quota reached");
});
