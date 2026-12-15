import { GenerationError } from "../application/generation-error.js";
import type {
  AIProvider,
  ProviderRequest,
  ProviderEvent,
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

export class SenseNovaAdapter implements AIProvider {
  readonly id = "sensenova";

  constructor(
    private readonly apiKey: string,
    private readonly modelId: string,
    private readonly region: SenseNovaRegion,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async *stream(
    input: ProviderRequest & { readonly signal: AbortSignal },
  ): AsyncIterable<ProviderEvent> {
    if (input.modelId !== this.modelId)
      throw new GenerationError("UNSUPPORTED_CAPABILITY");
    const effort = input.reasoningEffort;
    if (
      effort !== undefined &&
      (this.region !== "international" ||
        this.modelId !== "sensenova-6.8-flash-lite")
    )
      throw new GenerationError("UNSUPPORTED_CAPABILITY");
    let response: Response;
    try {
      response = await this.fetcher(SENSENOVA_CHAT_ENDPOINTS[this.region], {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          model: this.modelId,
          messages: input.messages,
          stream: true,
          max_tokens: 2000,
          ...(effort === undefined
            ? {}
            : effort === "none"
              ? { reasoning_effort: effort }
              : { thinking: { type: "enabled" }, reasoning_effort: effort }),
        }),
        signal: input.signal,
        redirect: "error",
        cache: "no-store",
      });
    } catch {
      throw new GenerationError("PROVIDER_UNAVAILABLE");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new GenerationError(
        response.status === 401
          ? "PROVIDER_AUTH_FAILED"
          : response.status === 403 || response.status === 404
            ? "PROVIDER_ACCESS_DENIED"
            : response.status === 429
              ? "PROVIDER_RATE_LIMITED"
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
      throw new GenerationError("GENERATION_FAILED");
    }
    for await (const data of readSseData(response.body, input.signal)) {
      if (data === "[DONE]") return;
      if (!data.trim()) continue;
      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch {
        throw new GenerationError("GENERATION_FAILED");
      }
      for (const event of parseSenseNovaPayload(payload)) yield event;
    }
    throw new GenerationError("GENERATION_FAILED");
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

export function parseSenseNovaPayload(value: unknown): ProviderEvent[] {
  if (!record(value) || record(value.error) || !Array.isArray(value.choices))
    throw new GenerationError("GENERATION_FAILED");
  const events: ProviderEvent[] = [];
  let privateProgress = false;
  if (value.choices.length > 1) throw new GenerationError("GENERATION_FAILED");
  if (value.choices.length === 1) {
    const choice: unknown = value.choices[0];
    if (!record(choice) || !record(choice.delta))
      throw new GenerationError("GENERATION_FAILED");
    if (choice.finish_reason === "length")
      throw new GenerationError("GENERATION_FAILED");
    if (
      choice.delta.reasoning !== undefined &&
      typeof choice.delta.reasoning !== "string"
    )
      throw new GenerationError("GENERATION_FAILED");
    privateProgress =
      typeof choice.delta.reasoning === "string" &&
      choice.delta.reasoning.trim().length > 0;
    if (choice.delta.content !== undefined) {
      if (typeof choice.delta.content !== "string")
        throw new GenerationError("GENERATION_FAILED");
      if (choice.delta.content)
        events.push({ type: "text_delta", text: choice.delta.content });
    }
  }
  if (value.usage !== undefined) {
    if (!record(value.usage)) throw new GenerationError("GENERATION_FAILED");
    const inputTokens = tokenCount(value.usage.prompt_tokens);
    const outputTokens = tokenCount(value.usage.completion_tokens);
    const totalTokens = tokenCount(value.usage.total_tokens);
    if (value.usage.prompt_tokens !== undefined && inputTokens === undefined)
      throw new GenerationError("GENERATION_FAILED");
    if (
      value.usage.completion_tokens !== undefined &&
      outputTokens === undefined
    )
      throw new GenerationError("GENERATION_FAILED");
    if (value.usage.total_tokens !== undefined && totalTokens === undefined)
      throw new GenerationError("GENERATION_FAILED");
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
      });
  }
  // Text or usage already signals activity. Never carry reasoning data forward.
  return privateProgress && events.length === 0
    ? [{ type: "progress" }]
    : events;
}

/** Frames are parsed by line rather than assuming a network chunk is one event. */
async function* readSseData(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let dataLines: string[] = [];
  let frameBytes = 0;
  let done = false;
  try {
    while (true) {
      if (signal.aborted) throw new GenerationError("PROVIDER_UNAVAILABLE");
      const next = await reader.read();
      if (next.done) break;
      try {
        buffer += decoder.decode(next.value, { stream: true });
      } catch {
        throw new GenerationError("GENERATION_FAILED");
      }
      if (Buffer.byteLength(buffer, "utf8") > maxFrameBytes)
        throw new GenerationError("GENERATION_FAILED");
      let lineEnd = buffer.indexOf("\n");
      while (lineEnd !== -1) {
        let line = buffer.slice(0, lineEnd);
        buffer = buffer.slice(lineEnd + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        frameBytes += Buffer.byteLength(line, "utf8") + 1;
        if (frameBytes > maxFrameBytes)
          throw new GenerationError("GENERATION_FAILED");
        if (!line) {
          if (dataLines.length) {
            const data = dataLines.join("\n");
            dataLines = [];
            frameBytes = 0;
            if (data === "[DONE]") done = true;
            yield data;
          } else frameBytes = 0;
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trimStart());
        }
        lineEnd = buffer.indexOf("\n");
      }
    }
    if (!done) throw new GenerationError("GENERATION_FAILED");
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
