import { describe, expect, it } from "vitest";
import { parseGenerationLimits } from "../application/validation.js";
import { LocalAdmission } from "./local-admission.js";

describe("process-local admission", () => {
  it("refunds the provisional key and slot after durable admission rejects, without refunding admitted runs", () => {
    const guard = new LocalAdmission(
      parseGenerationLimits({ maxRequestsPerWindow: 1 }),
    );
    const provisional = guard.reserve("trusted", "same-key", "same-hash");
    provisional(false);
    expect(guard.activeCount).toBe(0);
    const accepted = guard.reserve("trusted", "same-key", "same-hash");
    provisional(false);
    accepted();
    expect(guard.activeCount).toBe(0);
    expect(() =>
      guard.reserve("trusted", "different-key", "same-hash"),
    ).toThrow("quota exceeded");
  });
  it("rejects duplicates and fingerprint conflicts within one trusted principal", () => {
    const guard = new LocalAdmission(parseGenerationLimits());
    const release = guard.reserve("trusted-1", "request_1234", "hash-a");
    expect(() => guard.reserve("trusted-1", "request_1234", "hash-a")).toThrow(
      "already submitted",
    );
    expect(() => guard.reserve("trusted-1", "request_1234", "hash-b")).toThrow(
      "conflicts",
    );
    release();
    release();
    expect(guard.activeCount).toBe(0);
    const other = guard.reserve("trusted-2", "request_1234", "hash-b");
    other();
  });

  it("releases capacity and enforces request-window quotas", () => {
    const limits = parseGenerationLimits({
      maxConcurrent: 1,
      maxRequestsPerWindow: 1,
    });
    const guard = new LocalAdmission(limits);
    const release = guard.reserve("trusted-1", "request_1234", "hash-a");
    expect(() => guard.reserve("trusted-2", "request_5678", "hash-b")).toThrow(
      "Too many active",
    );
    release();
    expect(() => guard.reserve("trusted-1", "request_5678", "hash-b")).toThrow(
      "quota exceeded",
    );
  });

  it("expires terminal keys and quota entries with a controlled clock", () => {
    let now = 100;
    const limits = parseGenerationLimits({
      maxRequestsPerWindow: 1,
      quotaWindowMs: 10,
      idempotencyTtlMs: 10,
    });
    const guard = new LocalAdmission(limits, () => now);
    guard.reserve("trusted-1", "request_1234", "hash-a")();
    now = 111;
    guard.reserve("trusted-1", "request_1234", "hash-b")();
    expect(guard.activeCount).toBe(0);
  });

  it("charges admitted attempts until their individual expiry and scopes allowances by principal", () => {
    let now = 0;
    const guard = new LocalAdmission(
      parseGenerationLimits({ maxRequestsPerWindow: 2, quotaWindowMs: 10_000 }),
      () => now,
    );
    guard.reserve("trusted-1", "failed_attempt", "hash-a")();
    now = 2_000;
    guard.reserve("trusted-1", "second_attempt", "hash-b")();
    guard.reserve("trusted-2", "second_attempt", "hash-b")();
    expect(() => guard.reserve("trusted-1", "third_attempt", "hash-c")).toThrow(
      expect.objectContaining({ code: "QUOTA_EXCEEDED", retryAfterSeconds: 8 }),
    );
    now = 10_000;
    guard.reserve("trusted-1", "third_attempt", "hash-c")();
    expect(() =>
      guard.reserve("trusted-1", "fourth_attempt", "hash-d"),
    ).toThrow(
      expect.objectContaining({ code: "QUOTA_EXCEEDED", retryAfterSeconds: 2 }),
    );
  });

  it("retains an idempotency key for a full TTL after a long run ends", () => {
    let now = 100;
    const guard = new LocalAdmission(
      parseGenerationLimits({ idempotencyTtlMs: 10 }),
      () => now,
    );
    const release = guard.reserve("trusted-1", "request_1234", "hash-a");
    now = 120;
    expect(() => guard.reserve("trusted-1", "request_1234", "hash-a")).toThrow(
      "already submitted",
    );
    release();
    now = 129;
    expect(() => guard.reserve("trusted-1", "request_1234", "hash-a")).toThrow(
      "already submitted",
    );
    now = 131;
    guard.reserve("trusted-1", "request_1234", "hash-a")();
  });

  it("bounds remembered principals and keys", () => {
    const guard = new LocalAdmission(parseGenerationLimits({ maxEntries: 1 }));
    guard.reserve("trusted-1", "request_1234", "hash-a")();
    expect(() => guard.reserve("trusted-2", "request_5678", "hash-b")).toThrow(
      "capacity is unavailable",
    );
  });
});
