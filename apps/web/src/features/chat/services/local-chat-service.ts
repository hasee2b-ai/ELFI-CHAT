import { ChatServiceFailure } from "../types";
import { isReasoningEffort } from "../reasoning";
import type { ReasoningEffort, ThinkingCapability } from "../reasoning";
import type {
  ChatEvent,
  ChatModel,
  ChatService,
  ChatSubmitOptions,
} from "../types";

// The fixed fixture port is compiled only into the opt-in browser-test build.
const localOrigin =
  process.env.NEXT_PUBLIC_ELFI_FIXTURE === "true"
    ? "http://127.0.0.1:4101"
    : "http://127.0.0.1:4100";
const commonHeaders = { "X-Elfi-Local": "1" };
const maxFrameBytes = 64_000;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface LocalConversationSummary {
  id: string;
  title: string;
  lastActivityAt: string;
}
export interface LocalStoredMessage {
  id: string;
  sequence: number;
  role: "user" | "assistant";
  content: string;
  status: "completed" | "streaming" | "interrupted" | "failed";
  errorCode?: string;
  firstTextLatencyMs?: number;
  totalDurationMs?: number;
  reasoningEffort?: ReasoningEffort;
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
}

export async function loadLocalConversations(
  cursor?: string,
  fetcher: typeof fetch = fetch,
): Promise<{ items: LocalConversationSummary[]; nextCursor?: string }> {
  const query = new URLSearchParams({ limit: "50" });
  if (cursor) query.set("cursor", cursor);
  const response = await fetcher(
    `${localOrigin}/local/conversations?${query}`,
    { credentials: "include", headers: commonHeaders, cache: "no-store" },
  );
  if (!response.ok)
    throw new LocalChatFailure("Conversation history is unavailable.");
  const value: unknown = await response.json();
  if (!record(value) || !Array.isArray(value.items))
    throw new LocalChatFailure("Conversation history is invalid.");
  const items: LocalConversationSummary[] = value.items.map((item: unknown) => {
    if (
      !record(item) ||
      typeof item.id !== "string" ||
      !uuid.test(item.id) ||
      typeof item.title !== "string" ||
      typeof item.lastActivityAt !== "string"
    )
      throw new LocalChatFailure("Conversation history is invalid.");
    return {
      id: item.id,
      title: item.title,
      lastActivityAt: item.lastActivityAt,
    };
  });
  return {
    items,
    ...(typeof value.nextCursor === "string"
      ? { nextCursor: value.nextCursor }
      : {}),
  };
}

export async function loadLocalConversation(
  id: string,
  before?: number,
  fetcher: typeof fetch = fetch,
): Promise<{ messages: LocalStoredMessage[]; nextBefore?: number }> {
  if (!uuid.test(id)) throw new LocalChatFailure("Conversation was not found.");
  const query = new URLSearchParams({ limit: "50" });
  if (before !== undefined) query.set("before", String(before));
  const path =
    before === undefined
      ? `${localOrigin}/local/conversations/${id}?${query}`
      : `${localOrigin}/local/conversations/${id}/messages?${query}`;
  const response = await fetcher(path, {
    credentials: "include",
    headers: commonHeaders,
    cache: "no-store",
  });
  if (response.status === 404)
    throw new LocalChatFailure("Conversation was not found.");
  if (!response.ok)
    throw new LocalChatFailure("Conversation could not be restored.");
  const value: unknown = await response.json();
  if (!record(value) || !Array.isArray(value.messages))
    throw new LocalChatFailure("Conversation data is invalid.");
  const messages: LocalStoredMessage[] = value.messages.map((item: unknown) => {
    if (
      !record(item) ||
      typeof item.id !== "string" ||
      !uuid.test(item.id) ||
      typeof item.sequence !== "number" ||
      !Number.isSafeInteger(item.sequence) ||
      item.sequence < 1 ||
      (item.role !== "user" && item.role !== "assistant") ||
      typeof item.content !== "string" ||
      !storedStatus(item.status)
    )
      throw new LocalChatFailure("Conversation data is invalid.");
    return {
      id: item.id,
      sequence: item.sequence,
      role: item.role,
      content: item.content,
      status: item.status,
      ...(typeof item.errorCode === "string"
        ? { errorCode: item.errorCode }
        : {}),
      ...(typeof item.firstTextLatencyMs === "number"
        ? { firstTextLatencyMs: item.firstTextLatencyMs }
        : {}),
      ...(typeof item.totalDurationMs === "number"
        ? { totalDurationMs: item.totalDurationMs }
        : {}),
      ...(isReasoningEffort(item.reasoningEffort)
        ? { reasoningEffort: item.reasoningEffort }
        : {}),
      ...(record(item.usage)
        ? {
            usage: {
              ...(typeof item.usage.inputTokens === "number"
                ? { inputTokens: item.usage.inputTokens }
                : {}),
              ...(typeof item.usage.outputTokens === "number"
                ? { outputTokens: item.usage.outputTokens }
                : {}),
              ...(typeof item.usage.totalTokens === "number"
                ? { totalTokens: item.usage.totalTokens }
                : {}),
            },
          }
        : {}),
    };
  });
  const nextBefore =
    typeof value.nextBefore === "number" &&
    Number.isSafeInteger(value.nextBefore) &&
    value.nextBefore > 0
      ? value.nextBefore
      : undefined;
  return { messages, ...(nextBefore === undefined ? {} : { nextBefore }) };
}

const safeStreamFailureMessages: Readonly<Record<string, string>> = {
  PROVIDER_AUTH_FAILED: "The AI provider rejected the server credentials.",
  PROVIDER_ACCESS_DENIED: "The selected model is unavailable to this account.",
  PROVIDER_RATE_LIMITED:
    "The AI provider is limiting requests. Try again later.",
  PROVIDER_TIMEOUT: "The AI provider took too long to respond.",
  PROVIDER_UNAVAILABLE: "The AI provider is temporarily unavailable.",
  GENERATION_FAILED: "The response could not be completed.",
  STORAGE_UNAVAILABLE:
    "The response could not be saved. Reopen the conversation to check its status.",
};

export function safeStreamFailure(code: string): string {
  if (!Object.hasOwn(safeStreamFailureMessages, code))
    return "Response unavailable.";
  const message = safeStreamFailureMessages[code];
  return `${message} Error code: ${code}.`;
}

export class LocalChatFailure extends ChatServiceFailure {}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function storedStatus(value: unknown): value is LocalStoredMessage["status"] {
  return (
    value === "completed" ||
    value === "streaming" ||
    value === "interrupted" ||
    value === "failed"
  );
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
      typeof item.preview !== "boolean"
    )
      throw new LocalChatFailure("Model data is invalid.");
    models.push({
      id: item.id,
      name: item.name,
      preview: item.preview,
      thinking: parseThinkingCapability(item.thinking),
    });
  }
  return models;
}

function parseThinkingCapability(value: unknown): ThinkingCapability {
  if (record(value)) {
    if (value.kind === "unverified") return { kind: "unverified" };
    if (
      value.kind === "effort" &&
      Array.isArray(value.values) &&
      value.values.every(isReasoningEffort) &&
      new Set(value.values).size === value.values.length &&
      isReasoningEffort(value.default) &&
      value.values.includes(value.default)
    ) {
      return { kind: "effort", values: value.values, default: value.default };
    }
  }
  throw new LocalChatFailure("Model data is invalid.");
}

export class LocalChatService implements ChatService {
  constructor(
    private readonly fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
    private readonly accountMode = false,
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
          reasoningEffort: options.reasoningEffort,
          text,
          ...(options.conversationId
            ? { conversationId: options.conversationId }
            : {}),
        }),
        signal: options.signal,
        cache: "no-store",
      });
    } catch {
      if (options.signal.aborted)
        throw new LocalChatFailure("Request stopped.");
      throw new LocalChatFailure(
        this.accountMode
          ? "Could not reach the generation service."
          : "Could not reach the local inference service.",
      );
    }
    if (!response.ok || !response.body) {
      if (response.status === 401)
        throw new LocalChatFailure(
          this.accountMode
            ? "Your session expired. Sign in to continue."
            : "Local session expired. Refresh to unlock again.",
        );
      if (response.status === 429) {
        const payload: unknown = await response.json().catch(() => undefined);
        const code =
          record(payload) && record(payload.error)
            ? payload.error.code
            : undefined;
        if (code === "CONCURRENCY_LIMIT")
          throw new LocalChatFailure(
            this.accountMode
              ? "Generation is busy. Try again when the current response finishes."
              : "A local response is already running. Try again when it finishes.",
          );
        if (code === "QUOTA_EXCEEDED") {
          const retryAfter = response.headers.get("Retry-After");
          const scope = this.accountMode ? "Request" : "Local request";
          if (
            retryAfter &&
            /^[1-9]\d{0,4}$/.test(retryAfter) &&
            Number(retryAfter) <= (this.accountMode ? 86_400 : 3600)
          ) {
            const seconds = Number(retryAfter);
            const minutes = Math.floor(seconds / 60);
            const remainder = seconds % 60;
            const wait = [
              minutes ? `${minutes} min` : "",
              remainder ? `${remainder} sec` : "",
            ]
              .filter(Boolean)
              .join(" ");
            throw new LocalChatFailure(
              `${scope} allowance used. Try again in ${wait}.`,
            );
          }
          throw new LocalChatFailure(
            `${scope} allowance used. Try again later.`,
          );
        }
        throw new LocalChatFailure(
          "Request temporarily limited. Try again later.",
        );
      }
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
        if (event.type === "run.started") {
          started = true;
          if (event.conversationId)
            onEvent({
              type: "accepted",
              conversationId: event.conversationId,
              userMessageId: event.userMessageId,
              assistantMessageId: event.assistantMessageId,
            });
        }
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
      conversationId?: string;
      userMessageId?: string;
      assistantMessageId?: string;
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
  ) {
    if (value.type === "run.started") {
      const ids = [
        value.conversationId,
        value.userMessageId,
        value.assistantMessageId,
      ];
      if (
        ids.some((id) => id !== undefined) &&
        !ids.every((id) => typeof id === "string" && uuid.test(id))
      )
        throw new LocalChatFailure("Response event was invalid.");
      return {
        ...base,
        type: value.type,
        ...(typeof value.conversationId === "string"
          ? {
              conversationId: value.conversationId,
              userMessageId: String(value.userMessageId),
              assistantMessageId: String(value.assistantMessageId),
            }
          : {}),
      };
    }
    return { ...base, type: value.type };
  }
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
