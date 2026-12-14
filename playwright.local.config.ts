import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./apps/web/e2e",
  testMatch: "local-inference.spec.ts",
  outputDir: "test-results/local-run",
  workers: 1,
  use: {
    ...devices["Desktop Chrome"],
    channel: "msedge",
    baseURL: "http://127.0.0.1:3000",
  },
  webServer: {
    command:
      "npm --prefix apps/web run build && npm --prefix apps/web run start -- --hostname 127.0.0.1",
    url: "http://127.0.0.1:3000",
    reuseExistingServer: false,
    timeout: 60_000,
    env: { NEXT_PUBLIC_ELFI_LOCAL_INFERENCE: "true" },
  },
});
