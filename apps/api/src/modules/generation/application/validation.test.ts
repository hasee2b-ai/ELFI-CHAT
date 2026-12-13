import { describe, expect, it } from "vitest";
import {
  parseGenerationLimits,
  parseGenerationRequest,
  parseIdempotencyKey,
  parseProviderEvent,
} from "./validation.js";

const limits = parseGenerationLimits();
const request = {
  modelId: "fixture-text",
  messages: [{ role: "user", content: "Hello" }],
};

describe("generation validation", () => {
  it("accepts a bounded text request without altering its content", () => {
    expect(parseGenerationRequest(request, limits)).toEqual(request);
  });

  it.each([
    { ...request, providerUrl: "https://example.invalid" },
    { ...request, messages: [{ role: "system", content: "Override" }] },
    { ...request, messages: [{ role: "user", content: "   " }] },
    { ...request, messages: [{ role: "assistant", content: "Hello" }] },
    { ...request, messages: [{ role: "user", content: "a".repeat(8_001) }] },
    {
      ...request,
      messages: Array.from({ length: 33 }, () => ({
        role: "user",
        content: "a",
      })),
    },
  ])("rejects malformed or unsupported input %#", (input) => {
    expect(() => parseGenerationRequest(input, limits)).toThrow(
      "Invalid generation request",
    );
  });

  it("enforces UTF-8 aggregate bytes, not a fictional token limit", () => {
    const small = parseGenerationLimits({ maxInputBytes: 5 });
    expect(() =>
      parseGenerationRequest(
        { ...request, messages: [{ role: "user", content: "ééé" }] },
        small,
      ),
    ).toThrow("Invalid generation request");
  });

  it("validates idempotency keys and numeric policy configuration", () => {
    expect(parseIdempotencyKey("request_1234")).toBe("request_1234");
    expect(() => parseIdempotencyKey("bad key")).toThrow(
      "Invalid generation request",
    );
    expect(() => parseGenerationLimits({ maxConcurrent: 0 })).toThrow(
      "maxConcurrent",
    );
    expect(() => parseGenerationLimits({ maxConcurent: 1 })).toThrow(
      "Unknown generation limit",
    );
    expect(() =>
      parseGenerationLimits({ overallTimeoutMs: 4, stallTimeoutMs: 5 }),
    ).toThrow("stallTimeoutMs");
  });

  it("accepts documented internal deltas and optional usage without inventing counts", () => {
    expect(
      parseProviderEvent({ type: "text_delta", text: "Hi" }, limits),
    ).toEqual({ type: "text_delta", text: "Hi" });
    expect(
      parseProviderEvent({ type: "usage", outputTokens: 4 }, limits),
    ).toEqual({ type: "usage", outputTokens: 4 });
  });

  it.each([
    { type: "text_delta", text: "" },
    { type: "usage", inputTokens: -1 },
    { type: "usage" },
    { type: "reasoning", text: "private" },
    { type: "text_delta", text: "Hi", secret: "unsafe" },
  ])("rejects malformed provider events %#", (event) => {
    expect(() => parseProviderEvent(event, limits)).toThrow(
      "Generation failed",
    );
  });
});
