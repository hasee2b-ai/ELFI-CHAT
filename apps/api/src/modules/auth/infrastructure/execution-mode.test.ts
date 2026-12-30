import { describe, expect, it } from "vitest";
import { parseEnvironment } from "../../../config/environment.js";
import { executionMode } from "./execution-mode.js";
import { validateAuthStartup } from "./auth-config.js";

const database = "postgresql://127.0.0.1:45432/elfi_request_test_0123456789ab";
const fixture = {
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "4012",
  WEB_ORIGIN: "http://127.0.0.1:3009",
  DATABASE_URL: database,
  TEST_DATABASE_URL: database,
  ELFI_AUTH_EXECUTION_MODE: "request-scoped",
  ELFI_AUTH_ENABLED: "true",
  ELFI_AUTH_HTTP_LOOPBACK: "true",
  ELFI_AUTH_REGISTRATION: "false",
};
const validate = (values: NodeJS.ProcessEnv, injected = false) =>
  validateAuthStartup(parseEnvironment(values), values, injected);

const hosted = {
  NODE_ENV: "production",
  HOST: "0.0.0.0",
  VERCEL: "1",
  VERCEL_ENV: "production",
  VERCEL_AUTOMATION_BYPASS_SECRET: "synthetic-protection-fixture",
  WEB_ORIGIN: "https://elfi-test-web.vercel.app",
  DATABASE_URL:
    "postgresql://elfi_synthetic_runtime:synthetic@ep-fixture-pooler.us-east-1.aws.neon.tech/elfi_request_hosted_0123456789ab?sslmode=verify-full",
  ELFI_AUTH_EXECUTION_MODE: "hosted-synthetic",
  ELFI_AUTH_ENABLED: "true",
  ELFI_AUTH_RELAY_MODE: "remote",
  ELFI_AUTH_HTTP_LOOPBACK: "false",
  ELFI_AUTH_REGISTRATION: "false",
  ELFI_AUTH_PAID_INFERENCE: "false",
};

describe("hosted synthetic execution startup", () => {
  it("selects only the explicit isolated production profile", () => {
    expect(() => validate(hosted)).not.toThrow();
    expect(executionMode(parseEnvironment(hosted), hosted, false)).toBe(
      "hosted-synthetic",
    );
    expect(() => validate(hosted, true)).toThrow();
  });

  it.each([
    { ELFI_AUTH_EXECUTION_MODE: undefined },
    { NODE_ENV: "test" },
    { VERCEL: undefined },
    { VERCEL_ENV: "preview" },
    { NODE_TLS_REJECT_UNAUTHORIZED: "0" },
    { VERCEL_AUTOMATION_BYPASS_SECRET: undefined },
    { ELFI_AUTH_RELAY_MODE: "loopback" },
    { ELFI_AUTH_HTTP_LOOPBACK: "true" },
    { ELFI_AUTH_REGISTRATION: "true" },
    { ELFI_AUTH_PAID_INFERENCE: "true" },
    { ELFI_AUTH_PILOT_NO_ADMISSION_LIMITS: "true" },
    { SENSENOVA_API_KEY: "" },
    { TEST_DATABASE_URL: database },
    { DATABASE_URL: database },
    { DATABASE_URL: hosted.DATABASE_URL.replace("-pooler", "") },
    { DATABASE_URL: hosted.DATABASE_URL.replace("verify-full", "require") },
    {
      DATABASE_URL: hosted.DATABASE_URL.replace(
        "elfi_synthetic_runtime",
        "owner",
      ),
    },
    { DATABASE_URL: hosted.DATABASE_URL + "&host=localhost" },
    {
      DATABASE_URL: hosted.DATABASE_URL.replace(
        "elfi_request_hosted_0123456789ab",
        "neondb",
      ),
    },
  ])("fails closed for mixed settings %j", (overrides) => {
    expect(() => validate({ ...hosted, ...overrides })).toThrow();
  });
});

describe("request-scoped execution startup", () => {
  it("preserves the persistent default and accepts only an explicit synthetic request mode", () => {
    expect(executionMode(parseEnvironment(fixture), {}, false)).toBe(
      "persistent",
    );
    expect(executionMode(parseEnvironment(fixture), fixture, false)).toBe(
      "request-scoped",
    );
    expect(() => validate(fixture)).not.toThrow();
  });

  it.each([
    { ELFI_AUTH_EXECUTION_MODE: "auto" },
    { ELFI_AUTH_PAID_INFERENCE: "true" },
    { SENSENOVA_API_KEY: "fake-unit-test-value" },
    { SENSENOVA_REGION: "international" },
    { ELFI_AUTH_REGISTRATION: "true" },
    { ELFI_AUTH_PILOT_NO_ADMISSION_LIMITS: "true" },
    { ELFI_AUTH_HTTP_LOOPBACK: "false" },
    { HOST: "0.0.0.0" },
    { PORT: "4000" },
    { WEB_ORIGIN: "http://127.0.0.1:3000" },
    { TEST_DATABASE_URL: "postgresql://localhost/elfi_chat" },
    { DATABASE_URL: "postgresql://localhost/elfi_chat" },
    { NODE_ENV: "development" },
    { NODE_ENV: "production", WEB_ORIGIN: "https://localhost" },
  ])("rejects incompatible fixture settings %j", (override) => {
    expect(() => validate({ ...fixture, ...override })).toThrow();
  });

  it("rejects injecting any provider settings in request-scoped mode", () => {
    expect(() => validate(fixture, true)).toThrow();
  });
});
