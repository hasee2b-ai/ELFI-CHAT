import { describe, expect, it } from "vitest";
import { canonicalClientAddress, relayCredential } from "./remote-ingress.js";
import { sessionCookie } from "./auth-http.js";

describe("remote ingress configuration", () => {
  const env = {
    nodeEnv: "production",
    host: "0.0.0.0",
    port: 3000,
    webOrigin: "https://app.example.test",
    databaseUrl: "postgres://localhost/example",
  } as const;

  it("requires explicit authenticated ingress with safe production flags", () => {
    const flags = {
      ELFI_AUTH_ENABLED: "true",
      ELFI_AUTH_REGISTRATION: "false",
      ELFI_AUTH_RELAY_MODE: "remote",
      ELFI_RELAY_SECRET: Buffer.alloc(32, 6).toString("base64url"),
    };
    expect(() => relayCredential({ ELFI_AUTH_ENABLED: "true" }, env)).toThrow();
    expect(() =>
      relayCredential({ ...flags, ELFI_AUTH_PAID_INFERENCE: "true" }, env),
    ).toThrow();
    expect(relayCredential(flags, env)?.length).toBe(43);
  });

  it("canonicalizes IPv6 and mapped IPv4 and rejects ambiguous addresses", () => {
    expect(canonicalClientAddress("2001:0db8:0:0:0:0:0:1")).toBe("2001:db8::1");
    expect(canonicalClientAddress("::FFFF:192.0.2.1")).toBe("192.0.2.1");
    expect(canonicalClientAddress("192.0.2.1, 192.0.2.2")).toBeUndefined();
    expect(canonicalClientAddress("fe80::1%example")).toBeUndefined();
  });

  it("retains the host-only secure session cookie and clear cookie on HTTPS", () => {
    expect(
      sessionCookie(true, "synthetic", new Date(Date.now() + 10_000)),
    ).toMatch(
      /^__Host-elfi_session=synthetic; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/,
    );
    expect(sessionCookie(true, "")).toMatch(/Max-Age=0; Secure$/);
  });
});
