import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  outputDir: "test-results/standard",
  testDir: "./apps/web/e2e",
  testIgnore: ["local-inference.spec.ts", "authentication.spec.ts"],
  use: {
    ...devices["Desktop Chrome"],
    channel: "msedge",
    baseURL: "http://localhost:3002",
  },
  webServer: {
    command:
      "npm --prefix apps/web run build && npm --prefix apps/web run start -- --port 3002",
    url: "http://localhost:3002",
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NEXT_PUBLIC_ELFI_LOCAL_INFERENCE: "false",
      ELFI_AUTH_WEB: "false",
      ELFI_TEST_WORKSPACE_PREVIEW: "true",
    },
  },
});
