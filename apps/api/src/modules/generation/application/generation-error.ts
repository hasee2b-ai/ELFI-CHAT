export type GenerationErrorCode =
  | "INVALID_REQUEST"
  | "GENERATION_UNAVAILABLE"
  | "UNSUPPORTED_CAPABILITY"
  | "IMAGE_INPUT_UNAVAILABLE"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_AUTH_FAILED"
  | "PROVIDER_ACCESS_DENIED"
  | "PROVIDER_RATE_LIMITED"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_REQUEST_REJECTED"
  | "PROVIDER_STREAM_INVALID"
  | "OUTPUT_LIMIT_REACHED"
  | "CONTENT_FILTERED"
  | "UNSUPPORTED_TOOL_CALL"
  | "NO_ANSWER"
  | "QUOTA_EXCEEDED"
  | "CONCURRENCY_LIMIT"
  | "IDEMPOTENCY_CONFLICT"
  | "DUPLICATE_REQUEST"
  | "CAPACITY_EXCEEDED"
  | "GENERATION_FAILED"
  | "CONVERSATION_NOT_FOUND"
  | "REGENERATION_TARGET_STALE"
  | "CONTEXT_LIMIT_EXCEEDED"
  | "STORAGE_UNAVAILABLE";

const definitions: Record<
  GenerationErrorCode,
  { status: number; message: string }
> = {
  INVALID_REQUEST: { status: 400, message: "Invalid generation request" },
  GENERATION_UNAVAILABLE: { status: 503, message: "Generation is unavailable" },
  UNSUPPORTED_CAPABILITY: {
    status: 422,
    message: "Model capability is unavailable",
  },
  IMAGE_INPUT_UNAVAILABLE: {
    status: 422,
    message:
      "Remove the attached images or select a model that accepts images.",
  },
  PROVIDER_UNAVAILABLE: { status: 503, message: "AI provider is unavailable" },
  PROVIDER_AUTH_FAILED: {
    status: 502,
    message: "AI provider credentials were rejected",
  },
  PROVIDER_ACCESS_DENIED: {
    status: 502,
    message: "AI provider access was denied",
  },
  PROVIDER_RATE_LIMITED: {
    status: 429,
    message: "AI provider rate limit was reached",
  },
  PROVIDER_REQUEST_REJECTED: {
    status: 502,
    message: "AI provider rejected the request",
  },
  PROVIDER_STREAM_INVALID: {
    status: 502,
    message: "AI provider stream was invalid",
  },
  OUTPUT_LIMIT_REACHED: {
    status: 502,
    message: "The generation reached its output limit",
  },
  CONTENT_FILTERED: {
    status: 502,
    message: "The provider filtered the response",
  },
  UNSUPPORTED_TOOL_CALL: {
    status: 502,
    message: "Tool execution is unavailable",
  },
  NO_ANSWER: { status: 502, message: "The provider returned no answer" },
  PROVIDER_TIMEOUT: { status: 504, message: "Generation timed out" },
  QUOTA_EXCEEDED: { status: 429, message: "Request quota exceeded" },
  CONCURRENCY_LIMIT: { status: 429, message: "Too many active generations" },
  IDEMPOTENCY_CONFLICT: {
    status: 409,
    message: "Idempotency key conflicts with another request",
  },
  DUPLICATE_REQUEST: { status: 409, message: "Request was already submitted" },
  CAPACITY_EXCEEDED: {
    status: 503,
    message: "Generation capacity is unavailable",
  },
  GENERATION_FAILED: { status: 502, message: "Generation failed" },
  CONVERSATION_NOT_FOUND: { status: 404, message: "Conversation not found" },
  REGENERATION_TARGET_STALE: {
    status: 409,
    message: "Only the latest settled response can be regenerated",
  },
  CONTEXT_LIMIT_EXCEEDED: {
    status: 422,
    message: "Conversation is too long for the current request limit",
  },
  STORAGE_UNAVAILABLE: {
    status: 503,
    message: "Conversation storage is unavailable",
  },
};

export class GenerationError extends Error {
  readonly status: number;

  constructor(
    readonly code: GenerationErrorCode,
    readonly retryAfterSeconds?: number,
  ) {
    super(definitions[code].message);
    this.name = "GenerationError";
    this.status = definitions[code].status;
  }
}
