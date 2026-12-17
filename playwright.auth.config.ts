import { defineConfig, devices } from "@playwright/test";

const origin = "http://127.0.0.1:3003";
export default defineConfig({
  testDir: "./apps/web/e2e",
  testMatch: "authentication.spec.ts",
  outputDir: "test-results/auth",
  workers: 1,
  use: { ...devices["Desktop Edge"], channel: "msedge", baseURL: origin },
  webServer: [
    {
      command:
        "npm --prefix apps/api run build && node apps/api/scripts/auth-browser-fixture.mjs",
      url: "http://127.0.0.1:4003/health/ready",
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ELFI_AUTH_ENABLED: "true",
        ELFI_AUTH_HTTP_LOOPBACK: "true",
        ELFI_AUTH_REGISTRATION: "true",
        ELFI_AUTH_PAID_INFERENCE: "false",
        HOST: "127.0.0.1",
        PORT: "4003",
        WEB_ORIGIN: origin,
        NODE_ENV: "development",
      },
    },
    {
      command:
        "npm --prefix apps/web run build && npm --prefix apps/web run start -- --hostname 127.0.0.1 --port 3003",
      url: origin + "/login",
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ELFI_AUTH_WEB: "true",
        ELFI_AUTH_HTTP_LOOPBACK: "true",
        ELFI_AUTH_API_PORT: "4003",
        NEXT_PUBLIC_ELFI_LOCAL_INFERENCE: "false",
        NEXT_PUBLIC_ELFI_FIXTURE: "false",
        NODE_ENV: "production",
      },
    },
  ],
});
