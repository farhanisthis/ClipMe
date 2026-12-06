import { readFile } from "node:fs/promises";
import { expect, test, type FrameLocator, type Page, type WebSocketRoute } from "@playwright/test";
import { SAMPLE_FILE_NAME, SAMPLE_FILE_TEXT, SAMPLE_TEXT } from "../shared/demo";

const app = "http://127.0.0.1:5178";
const portfolio = "http://127.0.0.1:5180";

function clients(page: Page) {
  return { phone: page.frameLocator("#mobile"), laptop: page.frameLocator("#desktop") };
}

async function connected(page: Page) {
  await expect(page.locator("#state")).toHaveText("Both devices connected");
}

async function sendText(frame: FrameLocator, text: string) {
  await frame.getByRole("textbox", { name: "Send text" }).fill(text);
  await frame.getByRole("button", { name: "Sync now" }).click();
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
  await expect(phone.getByRole("textbox", { name: "Send text" })).toHaveValue(SAMPLE_TEXT);
  await expect(laptop.getByText(SAMPLE_TEXT, { exact: true })).toHaveCount(0);
  await phone.getByRole("button", { name: "Sync now" }).click();
  await expect(laptop.getByRole("region", { name: "Received content" }).getByText(SAMPLE_TEXT, { exact: true })).toBeVisible();
  await expect(laptop.getByText("New text received", { exact: true })).toBeVisible();

  await sendText(laptop, "A real reply from the laptop.");
  await expect(phone.getByText("A real reply from the laptop.", { exact: true })).toBeVisible();
  await phone.getByText("Earlier clips (1)", { exact: true }).click();
  await expect(phone.getByText(SAMPLE_TEXT, { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("text-on-phone-and-laptop.png") });

  await page.getByRole("button", { name: "Prepare sample file" }).click();
  const phoneSend = phone.getByRole("button", { name: "Send sample file" });
  const laptopDownload = laptop.getByRole("button", { name: "Download " + SAMPLE_FILE_NAME });
  await expect(phoneSend).toBeVisible();
  await laptop.getByRole("button", { name: "Files", exact: true }).click();
  await expect(laptopDownload).toHaveCount(0);
  await phoneSend.click();
  await expect(laptopDownload).toHaveCount(1);
  await downloadSample(page, laptop);

  await page.getByLabel("Device").selectOption("desktop");
  await page.getByRole("button", { name: "Prepare sample file" }).click();
  await laptop.getByRole("button", { name: "Send sample file" }).click();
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
    await clients(second).phone.getByRole("button", { name: "Files", exact: true }).click();
    await expect(clients(second).phone.getByText("Files added to the room will appear here.")).toBeVisible();
  } finally {
    await second.close();
  }

  expect(sockets).toHaveLength(2);
  await sockets[0].close({ code: 1012, reason: "Test reconnect" });
  await expect.poll(() => sockets.length).toBe(3);
  await connected(page);
  await phone.getByRole("button", { name: "Text Sharing" }).click();
  await laptop.getByRole("button", { name: "Text Sharing" }).click();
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
  await clients(page).laptop.getByRole("button", { name: "Files", exact: true }).click();
  await expect(clients(page).laptop.getByText("Files added to the room will appear here.")).toBeVisible();
});

test("all eight iframe sizes keep sender and recent content accessible", async ({ page }, info) => {
  await page.goto("/");
  await connected(page);
  const { phone, laptop } = clients(page);
  await sendText(phone, "Preview text from the phone.");
  await expect(laptop.getByText("Preview text from the phone.", { exact: true })).toBeVisible();
  const sizes = [
    ["mobile", 280, 560], ["mobile", 320, 640], ["mobile", 360, 720], ["mobile", 390, 844],
    ["desktop", 640, 400], ["desktop", 800, 500], ["desktop", 960, 600], ["desktop", 1120, 700],
  ] as const;
  for (const [id, width, height] of sizes) {
    const iframe = page.locator("#" + id);
    await iframe.evaluate((node, size) => {
      node.setAttribute("width", String(size.width));
      node.setAttribute("height", String(size.height));
    }, { width, height });
    const frame = page.frameLocator("#" + id);
    const layout = await frame.locator(".clipme-embed").evaluate(root => {
      const send = root.querySelector(".embed-primary")!.getBoundingClientRect();
      const recent = root.querySelector(".embed-receive")!.getBoundingClientRect();
      const text = root.querySelector("textarea")!.getBoundingClientRect();
      return { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth,
        sendBottom: send.bottom, recentTop: recent.top, recentLeft: recent.left, textLeft: text.left };
    });
    expect(layout.width).toBe(width);
    expect(layout.height).toBe(height);
    expect(layout.documentWidth).toBeLessThanOrEqual(width);
    expect(layout.sendBottom).toBeLessThan(height);
    expect(layout.recentTop).toBeLessThan(height - 80);
    if (id === "desktop") expect(layout.recentLeft).toBeGreaterThan(layout.textLeft);
    else expect(layout.recentTop).toBeGreaterThan(layout.sendBottom);
    if (width === 280 || width === 390 || width === 640 || width === 960) {
      await iframe.screenshot({ path: info.outputPath(id + "-" + width + "x" + height + ".png") });
    }
  }
});

test("standalone room UI and existing text flow remain available", async ({ page }) => {
  await page.goto(app);
  await expect(page.getByRole("group", { name: "Enter your 4-character ClipTag" })).toBeVisible();
  await page.goto(app + "/room/QA91");
  await expect(page.getByText("Sender Window", { exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Text to share" }).fill("Standalone still works.");
  await page.getByRole("button", { name: "Sync Now", exact: true }).click();
  await expect(page.getByText("Standalone still works.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "File Sharing" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: SAMPLE_FILE_NAME, mimeType: "text/plain", buffer: Buffer.from(SAMPLE_FILE_TEXT) });
  await downloadSample(page, page);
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
  const large = Buffer.alloc(2 * 1024 * 1024 + 1);
  const upload = await request.post(app + "/api/upload/" + session.id, {
    headers: { "x-room-access": access },
    multipart: { file: { name: "oversize.txt", mimeType: "text/plain", buffer: large } },
  });
  expect(upload.status()).toBe(413);
});
