import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:5184";

export default defineConfig({
  testDir: "./tests",
  use: { baseURL, extraHTTPHeaders: { "x-test-client": "127.0.0.1" } },
  webServer: {
    command: "node --import ./tests/ares.ts scripts/server.mjs",
    // The test server simulates distinct clients so parallel suites keep the real sign-up limits.
    env: { ADDRESS_HEADER: "x-test-client", HOST: "127.0.0.1", PORT: "5184", ORIGIN: baseURL },
    url: baseURL,
    reuseExistingServer: false,
  },
});
