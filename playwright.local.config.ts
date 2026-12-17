import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./apps/web/e2e",
  testMatch: "local-inference.spec.ts",
  outputDir: "test-results/local-run",
  workers: 1,
  use: {
    ...devices["Desktop Chrome"],
    channel: "msedge",
    baseURL: "http://127.0.0.1:3001",
  },
  webServer: {
    command:
      "npm --prefix apps/web run build && npm --prefix apps/web run start -- --hostname 127.0.0.1 --port 3001",
    url: "http://127.0.0.1:3001",
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NEXT_PUBLIC_ELFI_LOCAL_INFERENCE: "true",
      NEXT_PUBLIC_ELFI_FIXTURE: "true",
      ELFI_AUTH_WEB: "false",
    },
  },
});
