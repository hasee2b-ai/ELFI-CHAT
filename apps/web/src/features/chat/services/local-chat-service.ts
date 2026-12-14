import { ChatServiceFailure } from "../types";
import type {
  ChatEvent,
  ChatModel,
  ChatService,
  ChatSubmitOptions,
} from "../types";

const localOrigin = "http://127.0.0.1:4100";
const commonHeaders = { "X-Elfi-Local": "1" };
const maxFrameBytes = 64_000;

const safeStreamFailureMessages: Readonly<Record<string, string>> = {
  PROVIDER_AUTH_FAILED: "The AI provider rejected the server credentials.",
  PROVIDER_ACCESS_DENIED: "The selected model is unavailable to this account.",
  PROVIDER_RATE_LIMITED:
    "The AI provider is limiting requests. Try again later.",
  PROVIDER_TIMEOUT: "The AI provider took too long to respond.",
  PROVIDER_UNAVAILABLE: "The AI provider is temporarily unavailable.",
  GENERATION_FAILED: "The response could not be completed.",
};

function safeStreamFailure(code: string): string {
  if (!Object.hasOwn(safeStreamFailureMessages, code))
    return "Response unavailable.";
  const message = safeStreamFailureMessages[code];
  return `${message} Error code: ${code}.`;
}

export class LocalChatFailure extends ChatServiceFailure {}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function localSessionActive(
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetcher(`${localOrigin}/local/session`, {
      credentials: "include",
      headers: commonHeaders,
      cache: "no-store",
    });
    if (!response.ok) return false;
    const value: unknown = await response.json();
    return record(value) && value.authenticated === true;
  } catch {
    return false;
  }
}

export async function unlockLocalSession(
  secret: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const response = await fetcher(`${localOrigin}/local/session`, {
    method: "POST",
    credentials: "include",
    headers: { ...commonHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ secret }),
    cache: "no-store",
  });
  if (!response.ok)
    throw new LocalChatFailure("Local access could not be unlocked.");
}

export async function loadLocalModels(
  fetcher: typeof fetch = fetch,
): Promise<ChatModel[]> {
  const response = await fetcher(`${localOrigin}/local/models`, {
    credentials: "include",
    headers: commonHeaders,
    cache: "no-store",
  });
  if (!response.ok) throw new LocalChatFailure("Models are unavailable.");
  const value: unknown = await response.json();
  if (!record(value) || !Array.isArray(value.models))
    throw new LocalChatFailure("Model data is invalid.");
  const models: ChatModel[] = [];
  for (const item of value.models as unknown[]) {
    if (
      !record(item) ||
      typeof item.id !== "string" ||
      typeof item.name !== "string" ||
      typeof item.preview !== "boolean" ||
      !record(item.thinking) ||
      item.thinking.kind !== "unverified"
    )
      throw new LocalChatFailure("Model data is invalid.");
    models.push({
      id: item.id,
      name: item.name,
      preview: item.preview,
      thinking: { kind: "unverified" },
    });
  }
  return models;
}

export class LocalChatService implements ChatService {
  constructor(
    private readonly fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
  ) {}

  async submit(
    text: string,
    onEvent: (event: ChatEvent) => void,
    options?: ChatSubmitOptions,
  ): Promise<void> {
    if (
      !options ||
      options.messages.at(-1)?.role !== "user" ||
      options.messages.at(-1)?.content !== text
    )
      throw new LocalChatFailure("A valid model and message are required.");
    const idempotencyKey = crypto.randomUUID();
    let response: Response;
    try {
      response = await this.fetcher(`${localOrigin}/local/runs`, {
        method: "POST",
        credentials: "include",
        headers: {
          ...commonHeaders,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          modelId: options.modelId,
          messages: options.messages,
        }),
        signal: options.signal,
        cache: "no-store",
      });
    } catch {
      if (options.signal.aborted)
        throw new LocalChatFailure("Request stopped.");
      throw new LocalChatFailure(
        "Could not reach the local inference service.",
      );
    }
    if (!response.ok || !response.body) {
      if (response.status === 401)
        throw new LocalChatFailure(
          "Local session expired. Refresh to unlock again.",
        );
      if (response.status === 429)
        throw new LocalChatFailure("Local request limit reached.");
      throw new LocalChatFailure("Response could not be started.");
    }
    onEvent({ type: "accepted" });
    const assistantId = crypto.randomUUID();
    let expectedSequence = 1;
    let runId: string | undefined;
    let started = false;
    let terminal = false;
    let hasAnswerText = false;
    try {
      for await (const raw of readFrames(response.body)) {
        const event = parseLocalEvent(raw);
        if (
          event.sequence !== expectedSequence++ ||
          (runId && runId !== event.runId)
        )
          throw new LocalChatFailure("Response order was invalid.");
        if (
          (!started && event.type !== "run.started") ||
          (started && event.type === "run.started")
        )
          throw new LocalChatFailure("Response order was invalid.");
        if (event.type === "run.started") started = true;
        runId = event.runId;
        if (event.type === "message.delta") {
          hasAnswerText = true;
          onEvent({
            type: "delta",
            messageId: assistantId,
            content: event.content,
          });
        }
        if (event.type === "usage") onEvent({ type: "usage", ...event.usage });
        if (event.type === "run.completed") {
          terminal = true;
          onEvent(
            hasAnswerText
              ? { type: "completed", messageId: assistantId }
              : {
                  type: "failed",
                  messageId: assistantId,
                  reason: "No answer text was returned",
                },
          );
          break;
        }
        if (event.type === "run.cancelled") {
          terminal = true;
          onEvent({
            type: "interrupted",
            messageId: assistantId,
            reason: "Response stopped",
          });
          break;
        }
        if (event.type === "run.failed") {
          terminal = true;
          onEvent({
            type: "failed",
            messageId: assistantId,
            reason: safeStreamFailure(event.code),
          });
          break;
        }
      }
    } catch {
      if (options.signal.aborted) {
        onEvent({
          type: "interrupted",
          messageId: assistantId,
          reason: "Response stopped",
        });
        return;
      }
      throw new LocalChatFailure("Response was interrupted.");
    }
    if (!terminal) throw new LocalChatFailure("Response ended unexpectedly.");
  }
}

type LocalEvent =
  | {
      type: "run.started" | "run.completed" | "run.cancelled";
      runId: string;
      sequence: number;
    }
  | {
      type: "usage";
      runId: string;
      sequence: number;
      usage: {
        inputTokens?: number;
        outputTokens?: number;
        totalTokens?: number;
      };
    }
  | { type: "message.delta"; runId: string; sequence: number; content: string }
  | { type: "run.failed"; runId: string; sequence: number; code: string };

export function parseLocalEvent(value: unknown): LocalEvent {
  if (
    !record(value) ||
    value.version !== 1 ||
    typeof value.runId !== "string" ||
    typeof value.sequence !== "number" ||
    !Number.isSafeInteger(value.sequence) ||
    value.sequence < 1
  )
    throw new LocalChatFailure("Response event was invalid.");
  const base = { runId: value.runId, sequence: value.sequence };
  if (value.type === "usage") {
    const inputTokens = value.inputTokens;
    const outputTokens = value.outputTokens;
    const totalTokens = value.totalTokens;
    for (const count of [inputTokens, outputTokens, totalTokens]) {
      if (
        count !== undefined &&
        (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0)
      )
        throw new LocalChatFailure("Response usage was invalid.");
    }
    return {
      ...base,
      type: "usage",
      usage: {
        ...(typeof inputTokens === "number" ? { inputTokens } : {}),
        ...(typeof outputTokens === "number" ? { outputTokens } : {}),
        ...(typeof totalTokens === "number" ? { totalTokens } : {}),
      },
    };
  }
  if (value.type === "message.delta" && typeof value.content === "string")
    return { ...base, type: "message.delta", content: value.content };
  if (value.type === "run.failed" && typeof value.code === "string")
    return { ...base, type: "run.failed", code: value.code };
  if (
    value.type === "run.started" ||
    value.type === "run.completed" ||
    value.type === "run.cancelled"
  )
    return { ...base, type: value.type };
  throw new LocalChatFailure("Response event was invalid.");
}

async function* readFrames(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let dataLines: string[] = [];
  let frameBytes = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      buffer += decoder.decode(next.value, { stream: true });
      if (new TextEncoder().encode(buffer).length > maxFrameBytes)
        throw new LocalChatFailure("Response frame was too large.");
      let index = buffer.indexOf("\n");
      while (index !== -1) {
        let line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        frameBytes += new TextEncoder().encode(line).length + 1;
        if (frameBytes > maxFrameBytes)
          throw new LocalChatFailure("Response frame was too large.");
        if (!line) {
          if (dataLines.length) {
            const data = dataLines.join("\n");
            dataLines = [];
            frameBytes = 0;
            let value: unknown;
            try {
              value = JSON.parse(data);
            } catch {
              throw new LocalChatFailure("Response event was invalid.");
            }
            yield value;
          } else frameBytes = 0;
        } else if (line.startsWith("data:"))
          dataLines.push(line.slice(5).trimStart());
        index = buffer.indexOf("\n");
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
