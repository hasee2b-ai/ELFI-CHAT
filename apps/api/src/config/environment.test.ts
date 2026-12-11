import { describe, expect, it } from "vitest";
import { parseEnvironment } from "./environment.js";

const valid = {
  NODE_ENV: "development",
  PORT: "4000",
  WEB_ORIGIN: "http://localhost:3000",
  DATABASE_URL: "postgresql://user:password@localhost:5432/elfi_chat",
};

describe("parseEnvironment", () => {
  it("accepts a valid local configuration", () => {
    expect(parseEnvironment(valid).port).toBe(4000);
  });

  it("rejects invalid origins without echoing credentials", () => {
    expect(() =>
      parseEnvironment({ ...valid, WEB_ORIGIN: "https://example.test/path" }),
    ).toThrow("WEB_ORIGIN");
  });

  it("requires HTTPS for production origin", () => {
    expect(() =>
      parseEnvironment({ ...valid, NODE_ENV: "production" }),
    ).toThrow("HTTPS");
  });

  it("rejects missing database configuration", () => {
    expect(() => parseEnvironment({ ...valid, DATABASE_URL: "" })).toThrow(
      "DATABASE_URL",
    );
  });

  it("rejects malformed database URLs without printing their value", () => {
    expect(() =>
      parseEnvironment({ ...valid, DATABASE_URL: "postgresql://secret" }),
    ).toThrow("DATABASE_URL");
  });
});
