import { describe, expect, it, vi } from "vitest";
import {
  SenseNovaAdapter,
  SENSENOVA_CHAT_ENDPOINTS,
} from "./sensenova-adapter.js";
import { GenerationError } from "../application/generation-error.js";
import { assistantBehavior } from "../application/assistant-behavior.js";
import { GenerationEngine } from "../application/generation-engine.js";
import { parseGenerationLimits } from "../application/validation.js";
import { LocalAdmission } from "./local-admission.js";
import { createSenseNovaCatalog } from "./sensenova-catalog.js";

const modelId = "sensenova-6.8-flash-lite";
const input = {
  modelId,
  messages: [
    assistantBehavior,
    { role: "user", content: "fixture question" },
  ] as const,
  signal: new AbortController().signal,
};

function streamed(chunks: readonly Uint8Array[]): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
    {
      status: 200,
      headers: { "Content-Type": "text/event-stream; charset=utf-8" },
    },
  );
}

async function collect(provider: SenseNovaAdapter): Promise<unknown[]> {
  const events: unknown[] = [];
  for await (const event of provider.stream(input)) events.push(event);
  return events;
}

describe("SenseNova documented streaming adapter", () => {
  it.each(["none", "low", "medium", "high", "max"] as const)(
    "serializes the exact international payload for %s",
    async (reasoningEffort) => {
      const fetcher = vi.fn<typeof fetch>(async () =>
        streamed([new TextEncoder().encode("data: [DONE]\n\n")]),
      );
      const adapter = new SenseNovaAdapter(
        "fixture-key",
        modelId,
        "international",
        fetcher,
      );
      const limits = parseGenerationLimits();
      const engine = new GenerationEngine(
        adapter,
        createSenseNovaCatalog(modelId, "international").catalog,
        new LocalAdmission(limits),
        limits,
      );
      const session = engine.begin(
        { modelId, reasoningEffort, messages: [input.messages[1]] },
        { principalId: "fixture", idempotencyKey: "fixture-policy" },
      );
      const events: string[] = [];
      for await (const event of session.events()) events.push(event.type);
      expect(events).toEqual(["run.started", "run.completed"]);
      expect(fetcher).toHaveBeenCalledOnce();
      expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({
        model: modelId,
        messages: input.messages,
        stream: true,
        max_tokens: 2000,
        reasoning_effort: reasoningEffort,
        ...(reasoningEffort === "none"
          ? {}
          : { thinking: { type: "enabled" } }),
      });
    },
  );

  it.each([
    ["international", SENSENOVA_CHAT_ENDPOINTS.international],
    ["mainland_china", SENSENOVA_CHAT_ENDPOINTS.mainland_china],
  ] as const)(
    "sends only documented fields to the %s endpoint",
    async (region, expectedUrl) => {
      const fetcher = vi.fn<typeof fetch>(async () =>
        streamed([new TextEncoder().encode("data: [DONE]\n\n")]),
      );
      const adapter = new SenseNovaAdapter(
        "fixture-key-never-live",
        modelId,
        region,
        fetcher,
      );
      expect(await collect(adapter)).toEqual([]);
      expect(fetcher).toHaveBeenCalledOnce();
      const call = fetcher.mock.calls[0];
      if (!call) throw new Error("Expected one fixture fetch call");
      const [url, init] = call;
      expect(url).toBe(expectedUrl);
      expect(init?.redirect).toBe("error");
      expect(init?.headers).toMatchObject({
        Authorization: "Bearer fixture-key-never-live",
      });
      expect(JSON.parse(String(init?.body))).toEqual({
        model: modelId,
        messages: input.messages,
        stream: true,
        max_tokens: 2000,
      });
      expect(String(init?.body)).not.toContain("reasoning_effort");
      expect(String(init?.body)).not.toContain("thinking");
    },
  );

  it("parses split frames, UTF-8 splits, CRLF, reasoning omission, and actual usage", async () => {
    const encoder = new TextEncoder();
    const payload =
      'data: {"choices":[{"delta":{"reasoning":"private"}}]}\r\n\r\n' +
      'data: {"choices":[{"delta":{"content":"€"}}]}\n\n' +
      'data: {"choices":[],"usage":{"prompt_tokens":4,"completion_tokens":9,"total_tokens":13}}\n\n' +
      "data: [DONE]\n\n";
    const bytes = encoder.encode(payload);
    const euroIndex = bytes.indexOf(0xe2);
    const fetcher = vi.fn<typeof fetch>(async () =>
      streamed([
        bytes.slice(0, 11),
        bytes.slice(11, euroIndex + 1),
        bytes.slice(euroIndex + 1),
      ]),
    );
    const events = await collect(
      new SenseNovaAdapter("fixture-key", modelId, "international", fetcher),
    );
    expect(events).toEqual([
      { type: "progress" },
      { type: "text_delta", text: "€" },
      { type: "usage", inputTokens: 4, outputTokens: 9, totalTokens: 13 },
    ]);
    expect(JSON.stringify(events)).not.toContain("private");
  });

  it.each([
    [401, "PROVIDER_AUTH_FAILED"],
    [403, "PROVIDER_ACCESS_DENIED"],
    [404, "PROVIDER_ACCESS_DENIED"],
    [429, "PROVIDER_RATE_LIMITED"],
    [500, "PROVIDER_UNAVAILABLE"],
  ])("maps HTTP %i to safe %s", async (status, code) => {
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(
          '{"error":{"message":"fixture sensitive upstream body"}}',
          { status },
        ),
    );
    await expect(
      collect(
        new SenseNovaAdapter("fixture-key", modelId, "international", fetcher),
      ),
    ).rejects.toMatchObject({
      code,
    });
  });

  it.each([
    "data: {bad}\n\n",
    'data: {"error":{"message":"sensitive"}}\n\n',
    'data: {"choices":[{"delta":{"content":5}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',
  ])("fails safely on malformed or unfinished streams", async (frame) => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      streamed([new TextEncoder().encode(frame)]),
    );
    await expect(
      collect(
        new SenseNovaAdapter("fixture-key", modelId, "international", fetcher),
      ),
    ).rejects.toMatchObject({
      code: "GENERATION_FAILED",
    });
  });

  it("bounds a frame and rejects an unsupported model before fetch", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      streamed([new TextEncoder().encode("data: " + "x".repeat(65_000))]),
    );
    const adapter = new SenseNovaAdapter(
      "fixture-key",
      modelId,
      "international",
      fetcher,
    );
    await expect(collect(adapter)).rejects.toBeInstanceOf(GenerationError);
    await expect(
      (async () => {
        for await (const _ of adapter.stream({
          ...input,
          modelId: "arbitrary",
        }))
          void _;
      })(),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_CAPABILITY" });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
