import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  workers: 1,
  timeout: 45_000,
  reporter: "list",
  outputDir: process.env.CLIPME_TEST_ARTIFACTS ?? "test-results",
  use: { baseURL: "http://127.0.0.1:5180", viewport: { width: 1536, height: 1000 }, colorScheme: "dark", video: process.env.CLIPME_TEST_ARTIFACTS ? "on" : "off" },
  webServer: [
    {
      command: "node dist/index.js",
      reuseExistingServer: process.env.CLIPME_REUSE_LOCAL === "1",
      url: "http://127.0.0.1:5178",
      env: { NODE_ENV: "production", PORT: "5178", CLIPME_DEMO_ORIGINS: "http://127.0.0.1:5180" },
    },
    { command: "node tests/portfolio-host.mjs", url: "http://127.0.0.1:5180", reuseExistingServer: process.env.CLIPME_REUSE_LOCAL === "1" },
  ],
});
