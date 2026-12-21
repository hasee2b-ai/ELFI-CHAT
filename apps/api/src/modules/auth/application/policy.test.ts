import { describe, expect, it, vi } from "vitest";
import { Authentication } from "./authentication.js";
import { checkNewPassword, credentials, passwordInput } from "./policy.js";
import { readSessionCookie, sessionCookie } from "../presentation/auth-http.js";
import { PasswordHasher } from "../infrastructure/password-hasher.js";
import {
  configuredExecution,
  validateAuthStartup,
} from "../infrastructure/auth-config.js";
import { compromisedPasswordDigests } from "./compromised-passwords.js";
import { PrismaClient } from "../../../generated/prisma/index.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaAuthThrottle } from "../infrastructure/prisma-auth-throttle.js";

describe("authentication policies", () => {
  it("requires an explicit restricted development loopback for the daily override", () => {
    const production = {
      NODE_ENV: "production",
      ELFI_AUTH_PAID_INFERENCE: "true",
      ELFI_AUTH_DAILY_CEILING: "5",
      SENSENOVA_API_KEY: "fixture-key",
      SENSENOVA_MODEL: "sensenova-6.8-flash-lite",
      SENSENOVA_REGION: "international",
    };
    expect(configuredExecution(production)?.dailyLimit).toBe(5);
    const pilot = {
      ...production,
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      WEB_ORIGIN: "http://127.0.0.1:3000",
      ELFI_AUTH_HTTP_LOOPBACK: "true",
      ELFI_AUTH_REGISTRATION: "false",
      ELFI_AUTH_PILOT_NO_DAILY_LIMIT: "true",
    };
    expect(configuredExecution(pilot, true)?.dailyLimit).toBeNull();
    expect(() => configuredExecution(pilot)).toThrow("controlled loopback");
    expect(() =>
      configuredExecution({ ...pilot, NODE_ENV: "production" }, true),
    ).toThrow("controlled loopback");
    expect(() =>
      configuredExecution({ ...pilot, HOST: "0.0.0.0" }, true),
    ).toThrow("controlled loopback");
    expect(() =>
      configuredExecution({ ...pilot, ELFI_AUTH_REGISTRATION: "true" }, true),
    ).toThrow("controlled loopback");
    expect(() =>
      configuredExecution(
        { ...pilot, ELFI_AUTH_PILOT_NO_DAILY_LIMIT: "yes" },
        true,
      ),
    ).toThrow("must be true or false");
  });

  it("validates normalized Unicode passwords and rejected common passwords", () => {
    expect(passwordInput("e\u0301".repeat(15))).toBe("é".repeat(15));
    expect(() => passwordInput("🟠".repeat(14))).toThrow();
    expect(() =>
      checkNewPassword("correcthorsebatterystaple", "test@example.com"),
    ).toThrow();
    expect(compromisedPasswordDigests.size).toBe(329);
    expect(
      credentials({ email: " Alice+chat@Example.com ", password: "fixture" })
        .email,
    ).toBe("alice+chat@example.com");
    expect(() =>
      credentials({
        email: "alice@example.com",
        password: "fixture",
        principalId: "other",
      }),
    ).toThrow();
  });

  it("fails closed when authenticated execution lacks its explicit switch or positive ceiling", () => {
    const fixture = {
      SENSENOVA_API_KEY: "fixture-only-key",
      SENSENOVA_REGION: "international",
      SENSENOVA_MODEL: "sensenova-6.8-flash-lite",
    };
    expect(configuredExecution(fixture)).toBeUndefined();
    expect(
      configuredExecution({ ...fixture, ELFI_AUTH_PAID_INFERENCE: "true" }),
    ).toBeUndefined();
    expect(
      configuredExecution({
        ...fixture,
        ELFI_AUTH_PAID_INFERENCE: "true",
        ELFI_AUTH_DAILY_CEILING: "-1",
      }),
    ).toBeUndefined();
  });

  it("does not authenticate, renew, or acknowledge logout when session storage fails", async () => {
    const fail = async () => {
      throw new Error("fixture database unavailable");
    };
    const notify = vi.fn();
    const hasher = new PasswordHasher();
    const auth = new Authentication(
      {
        register: fail,
        findAccount: fail,
        issue: fail,
        resolve: fail,
        renew: fail,
        revoke: fail,
      },
      hasher,
      "unused fixture hash",
      notify,
      { take: vi.fn() },
    );
    await expect(auth.require("fixture token")).rejects.toThrow(
      "fixture database unavailable",
    );
    await expect(auth.renew("fixture token")).rejects.toThrow(
      "fixture database unavailable",
    );
    await expect(auth.logout("fixture token")).rejects.toThrow(
      "fixture database unavailable",
    );
    expect(notify).not.toHaveBeenCalled();
  });

  it("fails closed before account lookup and Argon2id work when throttle storage is unavailable", async () => {
    const client = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: "postgresql://127.0.0.1:1/fixture",
      }),
    });
    const transaction = vi
      .spyOn(client, "$transaction")
      .mockRejectedValue(new Error("fixture storage failure"));
    const accountWork = vi.fn();
    const passwordWork = vi.fn();
    const auth = new Authentication(
      {
        register: accountWork,
        findAccount: accountWork,
        issue: accountWork,
        resolve: accountWork,
        renew: accountWork,
        revoke: accountWork,
      },
      { hash: passwordWork, verify: passwordWork, needsUpgrade: passwordWork },
      "unused fixture hash",
      vi.fn(),
      new PrismaAuthThrottle(client),
    );
    const credentials = {
      email: "storage-fixture@example.test",
      password: "a synthetic fixture phrase",
    };
    try {
      await expect(auth.login(credentials, "127.0.0.1")).rejects.toMatchObject({
        status: 503,
        code: "AUTH_UNAVAILABLE",
      });
      await expect(
        auth.register(credentials, "127.0.0.1"),
      ).rejects.toMatchObject({ status: 503, code: "AUTH_UNAVAILABLE" });
      expect(transaction).toHaveBeenCalledTimes(2);
      expect(accountWork).not.toHaveBeenCalled();
      expect(passwordWork).not.toHaveBeenCalled();
    } finally {
      await client.$disconnect();
    }
  });

  it("uses Argon2id with unique salts and caps expensive concurrent work", async () => {
    const hasher = new PasswordHasher();
    const pending = [
      hasher.hash("an isolated fixture phrase"),
      hasher.hash("an isolated fixture phrase"),
    ];
    await expect(
      hasher.hash("an isolated fixture phrase"),
    ).rejects.toMatchObject({ status: 503 });
    const [first, second] = await Promise.all(pending);
    expect(first).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[^$]{22}\$[^$]{43}$/,
    );
    expect(first).not.toBe(second);
    if (!first) throw new Error("Fixture hash missing");
    await expect(
      hasher.verify(first, "an isolated fixture phrase"),
    ).resolves.toBe(true);
  });

  it("rejects production-only startup mistakes even when auth is disabled", () => {
    const production = {
      nodeEnv: "production",
      host: "127.0.0.1",
      port: 4000,
      webOrigin: "https://elfi.example.test",
      databaseUrl: "postgres://127.0.0.1/fixture",
    } as const;
    for (const key of [
      "ELFI_AUTH_REGISTRATION",
      "ELFI_AUTH_HTTP_LOOPBACK",
      "ELFI_AUTH_PAID_INFERENCE",
      "ELFI_AUTH_PILOT_NO_DAILY_LIMIT",
      "ELFI_AUTH_FLASH_69",
    ]) {
      expect(() =>
        validateAuthStartup(production, { [key]: "true" }, false),
      ).toThrow();
    }
    expect(() => validateAuthStartup(production, {}, true)).toThrow();
    expect(() =>
      validateAuthStartup(production, { ELFI_AUTH_ENABLED: "typo" }, false),
    ).toThrow();
    expect(() =>
      validateAuthStartup(production, { ELFI_AUTH_ENABLED: "true" }, false),
    ).not.toThrow();
  });

  it("requires a canonical single cookie and emits secure production attributes", () => {
    const token = Buffer.alloc(32, 1).toString("base64url");
    const pair = "__Host-elfi_session=" + token;
    expect(readSessionCookie(pair, true)).toBe(token);
    expect(() => readSessionCookie(pair + "; " + pair, true)).toThrow();
    const cookie = sessionCookie(true, token, new Date(Date.now() + 60_000));
    expect(cookie).toMatch(
      /^__Host-elfi_session=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/,
    );
    expect(cookie).not.toContain("Domain");
  });
});
