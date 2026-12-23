import { defineConfig, devices } from "@playwright/test";
import authenticated from "./playwright.auth.config";

const projects = [
  {
    name: "chromium",
    use: devices["Desktop Chrome"],
    testMatch: [
      "critical-path.qa.ts",
      "accessibility.qa.ts",
      "workspace-loading.qa.ts",
      "landing-auth.qa.ts",
    ],
  },
  {
    name: "edge",
    use: { ...devices["Desktop Edge"], channel: "msedge" },
    testMatch: "critical-path.qa.ts",
  },
  {
    name: "firefox",
    use: devices["Desktop Firefox"],
    testMatch: "critical-path.qa.ts",
  },
  {
    name: "webkit",
    use: devices["Desktop Safari"],
    testMatch: "critical-path.qa.ts",
  },
];

export default defineConfig({
  ...authenticated,
  outputDir: "test-results/phase10",
  use: {
    baseURL: "http://127.0.0.1:3003",
    actionTimeout: 8_000,
    navigationTimeout: 10_000,
    trace: "retain-on-failure",
  },
  testMatch: "**/*.qa.ts",
  projects:
    process.env.ELFI_QA_CHROMIUM_ONLY === "true"
      ? projects.slice(0, 1)
      : projects,
});
