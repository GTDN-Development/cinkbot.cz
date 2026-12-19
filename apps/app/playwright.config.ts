import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:5184";

export default defineConfig({
  testDir: "./tests",
  use: { baseURL },
  webServer: {
    command: "node build",
    env: { HOST: "127.0.0.1", PORT: "5184", ORIGIN: baseURL },
    url: baseURL,
    reuseExistingServer: false,
  },
});
