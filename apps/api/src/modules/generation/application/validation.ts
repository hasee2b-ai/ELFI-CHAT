import {
  imageLimits,
  isImageMediaType,
} from "../../conversations/application/image-policy.js";
import { GenerationError } from "./generation-error.js";
import { assistantBehavior } from "./assistant-behavior.js";
import { isReasoningEffort } from "../domain/reasoning.js";
import type {
  GenerationMessage,
  GenerationRequest,
  ProviderEvent,
} from "./contracts.js";

export interface GenerationLimits {
  readonly maxMessages: number;
  readonly maxMessageChars: number;
  readonly maxInputBytes: number;
  readonly maxDeltaChars: number;
  readonly maxOutputChars: number;
  readonly maxProviderEvents: number;
  readonly maxConcurrent: number;
  readonly maxRequestsPerWindow: number;
  readonly quotaWindowMs: number;
  readonly maxEntries: number;
  readonly idempotencyTtlMs: number;
  readonly overallTimeoutMs: number;
  readonly stallTimeoutMs: number;
  readonly maxSseBufferBytes: number;
  readonly backpressureTimeoutMs: number;
}

const defaults: GenerationLimits = {
  maxMessages: 32,
  maxMessageChars: 8_000,
  maxInputBytes: 32_000,
  maxDeltaChars: 4_000,
  maxOutputChars: 120_000,
  maxProviderEvents: 10_000,
  maxConcurrent: 4,
  maxRequestsPerWindow: 20,
  quotaWindowMs: 60 * 60_000,
  maxEntries: 512,
  idempotencyTtlMs: 10 * 60_000,
  overallTimeoutMs: 120_000,
  stallTimeoutMs: 60_000,
  maxSseBufferBytes: 64_000,
  backpressureTimeoutMs: 5_000,
};

export function parseGenerationLimits(values: unknown = {}): GenerationLimits {
  if (!isRecord(values)) throw new Error("Generation limits must be an object");
  if (Object.keys(values).some((key) => !Object.hasOwn(defaults, key))) {
    throw new Error("Unknown generation limit");
  }
  const result = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof GenerationLimits)[]) {
    const value = values[key];
    if (value === undefined) continue;
    if (
      typeof value !== "number" ||
      !Number.isSafeInteger(value) ||
      value < 1 ||
      value > 3_600_000
    ) {
      throw new Error(`${key} must be a positive safe integer at most 3600000`);
    }
    result[key] = value;
  }
  if (result.stallTimeoutMs > result.overallTimeoutMs) {
    throw new Error("stallTimeoutMs must not exceed overallTimeoutMs");
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

export function parseGenerationRequest(
  value: unknown,
  limits: GenerationLimits,
): GenerationRequest {
  if (
    !isRecord(value) ||
    !exactKeys(value, ["modelId", "messages", "reasoningEffort"])
  )
    throw new GenerationError("INVALID_REQUEST");
  if (
    typeof value.modelId !== "string" ||
    !/^[A-Za-z0-9._-]{1,100}$/.test(value.modelId)
  ) {
    throw new GenerationError("INVALID_REQUEST");
  }
  if (
    !Array.isArray(value.messages) ||
    value.messages.length < 1 ||
    value.messages.length + 1 > limits.maxMessages
  ) {
    throw new GenerationError("INVALID_REQUEST");
  }
  // The engine always prepends one trusted instruction to this context.
  let bytes = Buffer.byteLength(assistantBehavior.content, "utf8");
  if (assistantBehavior.content.length > limits.maxMessageChars)
    throw new GenerationError("INVALID_REQUEST");
  const messages: GenerationMessage[] = [];
  let imageCount = 0;
  let imageBytes = 0;
  for (const message of value.messages as unknown[]) {
    if (
      !isRecord(message) ||
      !exactKeys(message, ["role", "content", "images"])
    )
      throw new GenerationError("INVALID_REQUEST");
    if (message.role !== "user" && message.role !== "assistant")
      throw new GenerationError("INVALID_REQUEST");
    if (
      typeof message.content !== "string" ||
      !message.content.trim() ||
      message.content.length > limits.maxMessageChars
    ) {
      throw new GenerationError("INVALID_REQUEST");
    }
    bytes += Buffer.byteLength(message.content, "utf8");
    if (bytes > limits.maxInputBytes)
      throw new GenerationError("INVALID_REQUEST");
    const images = [];
    if (message.images !== undefined) {
      if (
        message.role !== "user" ||
        !Array.isArray(message.images) ||
        message.images.length > imageLimits.perMessage
      )
        throw new GenerationError("INVALID_REQUEST");
      for (const item of message.images as unknown[]) {
        if (
          !isRecord(item) ||
          !isImageMediaType(item.mediaType) ||
          !(item.bytes instanceof Uint8Array) ||
          !item.bytes.length ||
          item.bytes.length > imageLimits.fileBytes
        )
          throw new GenerationError("INVALID_REQUEST");
        imageCount++;
        imageBytes += item.bytes.length;
        if (
          imageCount > imageLimits.perContext ||
          imageBytes > imageLimits.contextBytes
        )
          throw new GenerationError("CONTEXT_LIMIT_EXCEEDED");
        images.push({ mediaType: item.mediaType, bytes: item.bytes });
      }
    }
    messages.push({
      role: message.role,
      content: message.content,
      ...(images.length ? { images } : {}),
    });
  }
  if (messages.at(-1)?.role !== "user")
    throw new GenerationError("INVALID_REQUEST");
  if (
    value.reasoningEffort !== undefined &&
    !isReasoningEffort(value.reasoningEffort)
  )
    throw new GenerationError("INVALID_REQUEST");
  return {
    modelId: value.modelId,
    messages,
    reasoningEffort: value.reasoningEffort,
  };
}

export function parseIdempotencyKey(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(value)) {
    throw new GenerationError("INVALID_REQUEST");
  }
  return value;
}

export function parseProviderEvent(
  value: unknown,
  limits: GenerationLimits,
): ProviderEvent {
  if (!isRecord(value) || typeof value.type !== "string")
    throw new GenerationError("GENERATION_FAILED");
  if (value.type === "progress") {
    if (!exactKeys(value, ["type"]))
      throw new GenerationError("GENERATION_FAILED");
    return { type: "progress" };
  }
  if (value.type === "text_delta") {
    if (
      !exactKeys(value, ["type", "text"]) ||
      typeof value.text !== "string" ||
      !value.text ||
      value.text.length > limits.maxDeltaChars
    ) {
      throw new GenerationError("GENERATION_FAILED");
    }
    return { type: "text_delta", text: value.text };
  }
  if (value.type === "usage") {
    if (
      !exactKeys(value, [
        "type",
        "inputTokens",
        "outputTokens",
        "totalTokens",
        "reasoningTokens",
        "cachedTokens",
      ])
    )
      throw new GenerationError("GENERATION_FAILED");
    const inputTokens = value.inputTokens;
    const outputTokens = value.outputTokens;
    const totalTokens = value.totalTokens;
    if (
      inputTokens === undefined &&
      outputTokens === undefined &&
      totalTokens === undefined
    )
      throw new GenerationError("GENERATION_FAILED");
    const { reasoningTokens, cachedTokens } = value;
    for (const count of [
      inputTokens,
      outputTokens,
      totalTokens,
      reasoningTokens,
      cachedTokens,
    ]) {
      if (
        count !== undefined &&
        (typeof count !== "number" ||
          !Number.isInteger(count) ||
          count < 0 ||
          count > 2_147_483_647)
      ) {
        throw new GenerationError("GENERATION_FAILED");
      }
    }
    return {
      type: "usage",
      ...(typeof reasoningTokens === "number" &&
      typeof outputTokens === "number" &&
      reasoningTokens <= outputTokens
        ? { reasoningTokens }
        : {}),
      ...(typeof cachedTokens === "number" &&
      typeof inputTokens === "number" &&
      cachedTokens <= inputTokens
        ? { cachedTokens }
        : {}),
      ...(typeof inputTokens === "number" ? { inputTokens } : {}),
      ...(typeof outputTokens === "number" ? { outputTokens } : {}),
      ...(typeof totalTokens === "number" ? { totalTokens } : {}),
    };
  }
  throw new GenerationError("GENERATION_FAILED");
}
