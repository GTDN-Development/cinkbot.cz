import { defineConfig } from "@playwright/test";

const port = process.env.CINKBOT_TEST_PORT ?? "5184";
const baseURL = "http://127.0.0.1:" + port;

export default defineConfig({
  testDir: "./tests",
  use: {
    baseURL,
    extraHTTPHeaders: { "x-test-client": "127.0.0.1" },
    // Keep DOM snapshots and network events without recording video frames on shared runners.
    trace: process.env.CI ? { mode: "retain-on-failure", screenshots: false } : "off",
  },
  webServer: {
    command: "node --import ./tests/ares.ts scripts/server.mjs",
    // The test server simulates distinct clients so parallel suites keep the real sign-up limits.
    env: { ADDRESS_HEADER: "x-test-client", HOST: "127.0.0.1", PORT: port, ORIGIN: baseURL },
    url: baseURL,
    reuseExistingServer: false,
  },
});
