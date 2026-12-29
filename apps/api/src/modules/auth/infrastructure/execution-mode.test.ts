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
