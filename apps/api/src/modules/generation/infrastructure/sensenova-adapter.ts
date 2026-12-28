import { flash, flashLite } from "./sensenova-catalog.js";
import { localOutputTokenLimit } from "../application/local-resource-policy.js";
import { GenerationError } from "../application/generation-error.js";
import type {
  AIProvider,
  ProviderRequest,
  ProviderEvent,
  ProviderFailureStage,
} from "../application/contracts.js";

/** Official regional endpoints. Never accept a client-supplied URL. */
export const SENSENOVA_CHAT_ENDPOINTS = {
  international: "https://token.sensenova.ai/v1/chat/completions",
  mainland_china: "https://token.sensenova.cn/v1/chat/completions",
} as const;
export type SenseNovaRegion = keyof typeof SENSENOVA_CHAT_ENDPOINTS;

export function isSenseNovaRegion(value: string): value is SenseNovaRegion {
  return Object.hasOwn(SENSENOVA_CHAT_ENDPOINTS, value);
}
const maxFrameBytes = 64_000;

export interface SenseNovaOutputBudget {
  readonly standard: number;
  readonly highMax: number;
}

export class SenseNovaAdapter implements AIProvider {
  readonly id = "sensenova";

  constructor(
    private readonly apiKey: string,
    private readonly modelIds: string | readonly string[],
    private readonly region: SenseNovaRegion,
    private readonly fetcher: typeof fetch = fetch,
    private readonly outputTokens?: Readonly<
      Record<typeof flash | typeof flashLite, SenseNovaOutputBudget>
    >,
  ) {}

  outputTokenBudget(
    modelId: string,
    effort?: ProviderRequest["reasoningEffort"],
  ): number {
    const budget =
      modelId === flash || modelId === flashLite
        ? this.outputTokens?.[modelId]
        : undefined;
    return (
      (effort === "high" || effort === "max"
        ? budget?.highMax
        : budget?.standard) ?? localOutputTokenLimit
    );
  }

  async *stream(
    input: ProviderRequest & { readonly signal: AbortSignal },
  ): AsyncIterable<ProviderEvent> {
    const model = input.modelId;
    const advanced = model === flash;
    const allowed =
      typeof this.modelIds === "string"
        ? this.modelIds === model
        : this.modelIds.includes(model);
    const effort = input.reasoningEffort;
    if (
      !allowed ||
      (model !== flashLite && !advanced) ||
      (this.region !== "international" && (advanced || effort !== undefined)) ||
      (advanced && effort === "medium")
    )
      throw new GenerationError("UNSUPPORTED_CAPABILITY");
    const report = input.reportDiagnostic;
    const invalid = (stage: ProviderFailureStage): never => {
      report?.({ type: "failure", stage });
      throw new GenerationError("PROVIDER_STREAM_INVALID");
    };
    let response: Response;
    try {
      const serializationStarted = performance.now();
      const body = JSON.stringify({
        model,
        messages: input.messages.map((message) => {
          if (!("images" in message) || !message.images?.length) return message;
          return {
            role: message.role,
            content: [
              { type: "text", text: message.content },
              ...message.images.map((image) => ({
                type: "image_url",
                image_url: {
                  url: `data:${image.mediaType};base64,${Buffer.from(image.bytes.buffer, image.bytes.byteOffset, image.bytes.byteLength).toString("base64")}`,
                },
              })),
            ],
          };
        }),
        stream: true,
        max_tokens: this.outputTokenBudget(model, effort),
        ...(effort === undefined
          ? {}
          : advanced || effort === "none"
            ? { reasoning_effort: effort }
            : { thinking: { type: "enabled" }, reasoning_effort: effort }),
      });
      report?.({
        type: "dispatch",
        requestBytes: Buffer.byteLength(body),
        serializationMs: Math.round(performance.now() - serializationStarted),
      });
      response = await this.fetcher(SENSENOVA_CHAT_ENDPOINTS[this.region], {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body,
        signal: input.signal,
        redirect: "error",
        cache: "no-store",
      });
    } catch {
      report?.({ type: "failure", stage: "dispatch" });
      throw new GenerationError("PROVIDER_UNAVAILABLE");
    }
    report?.({ type: "headers", status: response.status });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new GenerationError(
        response.status === 401
          ? "PROVIDER_AUTH_FAILED"
          : response.status === 403 || response.status === 404
            ? "PROVIDER_ACCESS_DENIED"
            : response.status === 429
              ? "PROVIDER_RATE_LIMITED"
              : response.status >= 400 && response.status < 500
                ? "PROVIDER_REQUEST_REJECTED"
                : "PROVIDER_UNAVAILABLE",
      );
    }
    if (
      !response.headers
        .get("content-type")
        ?.toLowerCase()
        .startsWith("text/event-stream") ||
      !response.body
    ) {
      await response.body?.cancel().catch(() => undefined);
      return invalid("invalid_response");
    }
    let lengthLimited = false;
    let hasAnswer = false;
    for await (const data of readSseData(
      response.body,
      input.signal,
      invalid,
    )) {
      if (data === "[DONE]") {
        report?.({ type: "terminal" });
        if (lengthLimited) throw new GenerationError("OUTPUT_LIMIT_REACHED");
        if (!hasAnswer) throw new GenerationError("NO_ANSWER");
        return;
      }
      if (!data.trim()) continue;
      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch {
        return invalid("json");
      }
      if (
        record(payload) &&
        payload.model !== undefined &&
        payload.model !== model
      )
        return invalid("model_mismatch");
      const first =
        record(payload) && Array.isArray(payload.choices)
          ? payload.choices[0]
          : undefined;
      const finish = record(first) ? first.finish_reason : undefined;
      if (
        finish === "stop" ||
        finish === "length" ||
        finish === "content_filter" ||
        finish === "tool_calls"
      ) {
        report?.({ type: "finish_reason", reason: finish });
      } else if (finish != null && finish !== "") {
        report?.({ type: "finish_reason", reason: "unknown" });
        return invalid("payload");
      }
      const toolCalls =
        record(first) && record(first.delta)
          ? first.delta.tool_calls
          : undefined;
      if (finish === "content_filter") {
        report?.({ type: "terminal" });
        throw new GenerationError("CONTENT_FILTERED");
      }
      if (
        finish === "tool_calls" ||
        (Array.isArray(toolCalls) && toolCalls.length > 0)
      ) {
        report?.({ type: "terminal" });
        throw new GenerationError("UNSUPPORTED_TOOL_CALL");
      }
      if (toolCalls != null && !Array.isArray(toolCalls))
        return invalid("payload");
      if (finish === "length") lengthLimited = true;
      let events: ProviderEvent[];
      try {
        events = parseSenseNovaPayload(payload, advanced);
      } catch (error) {
        report?.({ type: "failure", stage: "payload" });
        throw error;
      }
      report?.({ type: "valid_frame" });
      if (
        record(first) &&
        record(first.delta) &&
        typeof first.delta.reasoning === "string" &&
        first.delta.reasoning.trim()
      )
        report?.({ type: "reasoning_progress" });
      for (const event of events) {
        if (event.type === "text_delta" && event.text.trim()) hasAnswer = true;
        yield event;
      }
    }
    return invalid("missing_done");
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 2_147_483_647
    ? value
    : undefined;
}

export function parseSenseNovaPayload(
  value: unknown,
  advanced = false,
): ProviderEvent[] {
  if (record(value) && record(value.error))
    throw new GenerationError("PROVIDER_REQUEST_REJECTED");
  if (!record(value) || !Array.isArray(value.choices))
    throw new GenerationError("PROVIDER_STREAM_INVALID");
  const events: ProviderEvent[] = [];
  let privateProgress = false;
  if (value.choices.length > 1)
    throw new GenerationError("PROVIDER_STREAM_INVALID");
  if (value.choices.length === 1) {
    const choice: unknown = value.choices[0];
    if (!record(choice) || !record(choice.delta))
      throw new GenerationError("PROVIDER_STREAM_INVALID");
    if (
      choice.delta.reasoning !== undefined &&
      !(advanced && choice.delta.reasoning === null) &&
      typeof choice.delta.reasoning !== "string"
    )
      throw new GenerationError("PROVIDER_STREAM_INVALID");
    privateProgress =
      typeof choice.delta.reasoning === "string" &&
      choice.delta.reasoning.trim().length > 0;
    if (
      choice.delta.content !== undefined &&
      !(advanced && choice.delta.content === null)
    ) {
      if (typeof choice.delta.content !== "string")
        throw new GenerationError("PROVIDER_STREAM_INVALID");
      if (choice.delta.content)
        events.push({ type: "text_delta", text: choice.delta.content });
    }
  }
  if (value.usage !== undefined && !(advanced && value.usage === null)) {
    if (!record(value.usage))
      throw new GenerationError("PROVIDER_STREAM_INVALID");
    const inputTokens = tokenCount(value.usage.prompt_tokens);
    const outputTokens = tokenCount(value.usage.completion_tokens);
    const reportedTotal = tokenCount(value.usage.total_tokens);
    const totalTokens =
      advanced &&
      inputTokens !== undefined &&
      outputTokens !== undefined &&
      reportedTotal !== inputTokens + outputTokens
        ? undefined
        : reportedTotal;
    const reasoningTokens = advanced
      ? subset(
          value.usage.completion_tokens_details,
          "reasoning_tokens",
          outputTokens,
        )
      : undefined;
    const cachedTokens = advanced
      ? subset(value.usage.prompt_tokens_details, "cached_tokens", inputTokens)
      : undefined;
    if (value.usage.prompt_tokens !== undefined && inputTokens === undefined)
      throw new GenerationError("PROVIDER_STREAM_INVALID");
    if (
      value.usage.completion_tokens !== undefined &&
      outputTokens === undefined
    )
      throw new GenerationError("PROVIDER_STREAM_INVALID");
    if (value.usage.total_tokens !== undefined && reportedTotal === undefined)
      throw new GenerationError("PROVIDER_STREAM_INVALID");
    if (
      inputTokens !== undefined ||
      outputTokens !== undefined ||
      totalTokens !== undefined
    )
      events.push({
        type: "usage",
        ...(inputTokens === undefined ? {} : { inputTokens }),
        ...(outputTokens === undefined ? {} : { outputTokens }),
        ...(totalTokens === undefined ? {} : { totalTokens }),
        ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
        ...(cachedTokens === undefined ? {} : { cachedTokens }),
      });
  }
  // Text or usage already signals activity. Never carry reasoning data forward.
  if (
    privateProgress &&
    !events.some(
      (event) =>
        event.type === "usage" ||
        (event.type === "text_delta" && event.text.trim()),
    )
  )
    events.push({ type: "progress" });
  return events;
}

function subset(details: unknown, key: string, parent: number | undefined) {
  const count = record(details) ? tokenCount(details[key]) : undefined;
  return count !== undefined && parent !== undefined && count <= parent
    ? count
    : undefined;
}

/** Frames are parsed by line rather than assuming a network chunk is one event. */
async function* readSseData(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  invalid: (stage: ProviderFailureStage) => never,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let dataLines: string[] = [];
  let frameBytes = 0;
  let skipLf = false;
  try {
    while (true) {
      if (signal.aborted) throw new GenerationError("PROVIDER_UNAVAILABLE");
      const next = await reader.read().catch(() => invalid("transport"));
      if (next.done) break;
      try {
        const chunk = decoder.decode(next.value, { stream: true });
        if (!chunk) continue;
        buffer += skipLf && chunk.startsWith("\n") ? chunk.slice(1) : chunk;
        skipLf = false;
      } catch {
        return invalid("frame");
      }
      let cursor = 0;
      const lineBreak = /\r\n|\r|\n/g;
      for (const match of buffer.matchAll(lineBreak)) {
        const lineEnd = match.index;
        if (match[0] === "\r" && lineEnd === buffer.length - 1) skipLf = true;
        const line = buffer.slice(cursor, lineEnd);
        cursor = lineEnd + match[0].length;
        frameBytes += Buffer.byteLength(line, "utf8") + match[0].length;
        if (frameBytes > maxFrameBytes) return invalid("frame");
        if (!line) {
          if (dataLines.length) {
            const data = dataLines.join("\n");
            dataLines = [];
            frameBytes = 0;
            yield data;
          } else frameBytes = 0;
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
      buffer = buffer.slice(cursor);
      if (frameBytes + Buffer.byteLength(buffer, "utf8") > maxFrameBytes)
        return invalid("frame");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
