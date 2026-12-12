import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./apps/web/e2e",
  use: {
    ...devices["Desktop Chrome"],
    channel: "msedge",
    baseURL: "http://localhost:3000",
  },
  webServer: {
    command:
      "npm --prefix apps/web run build && npm --prefix apps/web run start",
    url: "http://localhost:3000",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
