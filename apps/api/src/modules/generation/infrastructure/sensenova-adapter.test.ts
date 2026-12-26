import { describe, expect, it, vi } from "vitest";
import {
  SenseNovaAdapter,
  SENSENOVA_CHAT_ENDPOINTS,
  parseSenseNovaPayload,
} from "./sensenova-adapter.js";
import { GenerationError } from "../application/generation-error.js";
import { assistantBehavior } from "../application/assistant-behavior.js";
import { GenerationEngine } from "../application/generation-engine.js";
import { parseGenerationLimits } from "../application/validation.js";
import { LocalAdmission } from "./local-admission.js";
import { createSenseNovaCatalog } from "./sensenova-catalog.js";

const modelId = "sensenova-6.8-flash-lite";
const fixtureAnswer =
  'data: {"choices":[{"delta":{"content":"Fixture answer"}}]}\n\ndata: [DONE]\n\n';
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

async function collectFrom(stream: AsyncIterable<unknown>): Promise<unknown[]> {
  const events: unknown[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe("SenseNova documented streaming adapter", () => {
  it("selects the configured provider budget by model and supported effort", async () => {
    const advanced = "sensenova-6.9-flash";
    const fetcher = vi.fn<typeof fetch>(async () =>
      streamed([new TextEncoder().encode(fixtureAnswer)]),
    );
    const adapter = new SenseNovaAdapter(
      "fixture",
      [modelId, advanced],
      "international",
      fetcher,
      {
        [modelId]: { standard: 1500, highMax: 1800 },
        [advanced]: { standard: 4096, highMax: 8192 },
      },
    );
    for (const [model, effort, maxTokens] of [
      [modelId, undefined, 1500],
      [modelId, "none", 1500],
      [modelId, "low", 1500],
      [modelId, "medium", 1500],
      [modelId, "high", 1800],
      [modelId, "max", 1800],
      [advanced, "none", 4096],
      [advanced, "low", 4096],
      [advanced, "high", 8192],
      [advanced, "max", 8192],
    ] as const) {
      await collectFrom(
        adapter.stream({ ...input, modelId: model, reasoningEffort: effort }),
      );
      expect(
        JSON.parse(String(fetcher.mock.lastCall?.[1]?.body)),
      ).toMatchObject({
        model,
        max_tokens: maxTokens,
      });
    }
  });
  it.each([modelId, "sensenova-6.9-flash"])(
    "accepts coalesced frames larger than the per-frame budget for %s",
    async (model) => {
      const frame = `data: ${JSON.stringify({ model, choices: [{ delta: { reasoning: "x".repeat(34_000) } }] })}\r\n\r\n`;
      const bytes = new TextEncoder().encode(frame.repeat(2) + fixtureAnswer);
      const fetcher = vi.fn<typeof fetch>(async () => streamed([bytes]));
      const adapter = new SenseNovaAdapter(
        "fixture",
        model,
        "international",
        fetcher,
      );
      await expect(
        collectFrom(adapter.stream({ ...input, modelId: model })),
      ).resolves.toEqual([
        { type: "progress" },
        { type: "progress" },
        { type: "text_delta", text: "Fixture answer" },
      ]);
    },
  );

  it("rejects an oversized individual frame even across chunks", async () => {
    const encode = (s: string) => new TextEncoder().encode(s);
    const fetcher = vi.fn<typeof fetch>(async () =>
      streamed([
        encode(
          'data: {"choices":[{"delta":{"reasoning":"' + "x".repeat(33_000),
        ),
        encode("x".repeat(33_000) + '"}}]}\n\n'),
      ]),
    );
    const adapter = new SenseNovaAdapter(
      "fixture",
      modelId,
      "international",
      fetcher,
    );
    const reportDiagnostic = vi.fn();
    await expect(
      collectFrom(adapter.stream({ ...input, reportDiagnostic })),
    ).rejects.toMatchObject({ code: "PROVIDER_STREAM_INVALID" });
    expect(reportDiagnostic).toHaveBeenLastCalledWith({
      type: "failure",
      stage: "frame",
    });
  });

  it("supports CR, split CRLF and empty comment frames without duplicating events", async () => {
    const encode = (s: string) => new TextEncoder().encode(s);
    const fetcher = vi.fn<typeof fetch>(async () =>
      streamed([
        encode(": heartbeat\r"),
        encode("\n\r"),
        encode('data: {"choices":[{"delta":{"content":"Visible"}}]}\r\r'),
        encode("data: [DONE]\r\r"),
      ]),
    );
    const adapter = new SenseNovaAdapter(
      "fixture",
      modelId,
      "international",
      fetcher,
    );
    await expect(collect(adapter)).resolves.toEqual([
      { type: "text_delta", text: "Visible" },
    ]);
  });

  it.each([modelId, "sensenova-6.9-flash"])(
    "does not report a successful %s answer when only reasoning arrived",
    async (model) => {
      const fetcher = vi.fn<typeof fetch>(async () =>
        streamed([
          new TextEncoder().encode(
            'data: {"choices":[{"delta":{"reasoning":"private fixture"}}]}\n\ndata: [DONE]\n\n',
          ),
        ]),
      );
      const adapter = new SenseNovaAdapter(
        "fixture",
        model,
        "international",
        fetcher,
      );
      await expect(
        collectFrom(adapter.stream({ ...input, modelId: model })),
      ).rejects.toMatchObject({ code: "NO_ANSWER" });
    },
  );
  it("preserves Flash partial text and usage before reporting the output limit", async () => {
    const flash = "sensenova-6.9-flash";
    const frames = [
      'data: {"choices":[{"delta":{"content":"Fixture partial answer"},"finish_reason":"length"}]}\n\n',
      'data: {"choices":[],"usage":{"completion_tokens":8192,"completion_tokens_details":{"reasoning_tokens":7800}}}\n\n',
      "data: [DONE]\n\n",
    ];
    const fetcher = vi.fn<typeof fetch>(async () =>
      streamed(frames.map((frame) => new TextEncoder().encode(frame))),
    );
    const adapter = new SenseNovaAdapter(
      "fixture",
      [flash],
      "international",
      fetcher,
      {
        [modelId]: { standard: 2000, highMax: 2000 },
        [flash]: { standard: 4096, highMax: 8192 },
      },
    );
    const events = adapter
      .stream({ ...input, modelId: flash, reasoningEffort: "high" })
      [Symbol.asyncIterator]();
    await expect(events.next()).resolves.toMatchObject({
      value: { type: "text_delta", text: "Fixture partial answer" },
    });
    await expect(events.next()).resolves.toMatchObject({
      value: { type: "usage", outputTokens: 8192, reasoningTokens: 7800 },
    });
    await expect(events.next()).rejects.toMatchObject({
      code: "OUTPUT_LIMIT_REACHED",
    });
  });

  it("sends Flash text as text and rejects attribution from a different returned model", async () => {
    const flash = "sensenova-6.9-flash";
    const fetcher = vi.fn<typeof fetch>(async () =>
      streamed([
        new TextEncoder().encode(
          `data: ${JSON.stringify({ model: modelId, choices: [{ delta: { content: "Wrong model" } }] })}\n\n`,
        ),
      ]),
    );
    const adapter = new SenseNovaAdapter(
      "fixture",
      [modelId, flash],
      "international",
      fetcher,
    );
    const reportDiagnostic = vi.fn();
    await expect(
      collectFrom(
        adapter.stream({
          ...input,
          modelId: flash,
          reasoningEffort: "low",
          reportDiagnostic,
        }),
      ),
    ).rejects.toMatchObject({ code: "PROVIDER_STREAM_INVALID" });
    expect(reportDiagnostic).toHaveBeenLastCalledWith({
      type: "failure",
      stage: "model_mismatch",
    });
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({
      model: flash,
      messages: input.messages,
      stream: true,
      max_tokens: 2000,
      reasoning_effort: "low",
    });
  });

  it("keeps valid Flash parent counts and drops inconsistent totals and subsets", () => {
    expect(
      parseSenseNovaPayload(
        {
          choices: [],
          usage: {
            prompt_tokens: 2,
            completion_tokens: 4,
            total_tokens: 9,
            prompt_tokens_details: { cached_tokens: 3 },
            completion_tokens_details: { reasoning_tokens: -1 },
          },
        },
        true,
      ),
    ).toEqual([{ type: "usage", inputTokens: 2, outputTokens: 4 }]);
  });
  it.each(["none", "low", "high", "max"] as const)(
    "dispatches Flash with exact %s reasoning and reports usage subsets",
    async (effort) => {
      const flash = "sensenova-6.9-flash";
      const encode = (frame: unknown) =>
        new TextEncoder().encode(`data: ${JSON.stringify(frame)}\n\n`);
      const fetcher = vi.fn<typeof fetch>(async () =>
        streamed([
          encode({
            model: flash,
            choices: [
              { delta: { content: null, reasoning: "fixture-private" } },
            ],
          }),
          encode({
            model: flash,
            choices: [
              { delta: { content: "Fixture answer" }, finish_reason: "stop" },
            ],
          }),
          encode({
            choices: [],
            usage: {
              prompt_tokens: 11,
              completion_tokens: 9,
              total_tokens: 20,
              completion_tokens_details: { reasoning_tokens: 4 },
              prompt_tokens_details: { cached_tokens: 3 },
            },
          }),
          new TextEncoder().encode("data: [DONE]\n\n"),
        ]),
      );
      const adapter = new SenseNovaAdapter(
        "fixture",
        [modelId, flash],
        "international",
        fetcher,
      );
      const messages = [
        assistantBehavior,
        {
          ...input.messages[1],
          images: [
            { mediaType: "image/png" as const, bytes: Uint8Array.of(1, 2, 3) },
          ],
        },
      ] as const;
      const events = await collectFrom(
        adapter.stream({
          ...input,
          messages,
          modelId: flash,
          reasoningEffort: effort,
        }),
      );
      expect(events).toEqual([
        { type: "progress" },
        { type: "text_delta", text: "Fixture answer" },
        {
          type: "usage",
          inputTokens: 11,
          outputTokens: 9,
          totalTokens: 20,
          reasoningTokens: 4,
          cachedTokens: 3,
        },
      ]);
      expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({
        model: flash,
        messages: [
          assistantBehavior,
          {
            role: "user",
            content: [
              { type: "text", text: input.messages[1].content },
              {
                type: "image_url",
                image_url: { url: "data:image/png;base64,AQID" },
              },
            ],
          },
        ],
        stream: true,
        max_tokens: 2000,
        reasoning_effort: effort,
      });
    },
  );

  it.each([
    ["length", "OUTPUT_LIMIT_REACHED"],
    ["tool_calls", "UNSUPPORTED_TOOL_CALL"],
    ["content_filter", "CONTENT_FILTERED"],
    ["unknown", "PROVIDER_STREAM_INVALID"],
    ["stop", "NO_ANSWER"],
  ])("maps Flash finish reason %s safely", async (finish, code) => {
    const flash = "sensenova-6.9-flash";
    const fetcher = vi.fn<typeof fetch>(async () =>
      streamed([
        new TextEncoder().encode(
          `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`,
        ),
      ]),
    );
    const adapter = new SenseNovaAdapter(
      "fixture",
      [flash],
      "international",
      fetcher,
    );
    await expect(
      collectFrom(adapter.stream({ ...input, modelId: flash })),
    ).rejects.toMatchObject({ code });
    await expect(
      collectFrom(
        adapter.stream({ ...input, modelId: flash, reasoningEffort: "medium" }),
      ),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_CAPABILITY" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("serializes ordered private image bytes as data URL blocks", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      streamed([new TextEncoder().encode(fixtureAnswer)]),
    );
    const adapter = new SenseNovaAdapter(
      "fixture-key",
      modelId,
      "international",
      fetcher,
    );
    for await (const event of adapter.stream({
      ...input,
      reasoningEffort: "none",
      messages: [
        assistantBehavior,
        {
          ...input.messages[1],
          images: [
            { mediaType: "image/png", bytes: Uint8Array.of(1, 2, 3) },
            { mediaType: "image/jpeg", bytes: Uint8Array.of(4, 5) },
          ],
        },
      ],
    }))
      expect(event).toBeDefined();
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({
      model: modelId,
      messages: [
        assistantBehavior,
        {
          role: "user",
          content: [
            { type: "text", text: "fixture question" },
            {
              type: "image_url",
              image_url: { url: "data:image/png;base64,AQID" },
            },
            {
              type: "image_url",
              image_url: { url: "data:image/jpeg;base64,BAU=" },
            },
          ],
        },
      ],
      stream: true,
      max_tokens: 2000,
      reasoning_effort: "none",
    });
  });

  it.each(["none", "low", "medium", "high", "max"] as const)(
    "serializes the exact international payload for %s",
    async (reasoningEffort) => {
      const fetcher = vi.fn<typeof fetch>(async () =>
        streamed([new TextEncoder().encode(fixtureAnswer)]),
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
      expect(events).toEqual(["run.started", "message.delta", "run.completed"]);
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
        streamed([new TextEncoder().encode(fixtureAnswer)]),
      );
      const adapter = new SenseNovaAdapter(
        "fixture-key-never-live",
        modelId,
        region,
        fetcher,
      );
      expect(await collect(adapter)).toEqual([
        { type: "text_delta", text: "Fixture answer" },
      ]);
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
    [400, "PROVIDER_REQUEST_REJECTED"],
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
      code: frame.includes('"error"')
        ? "PROVIDER_REQUEST_REJECTED"
        : "PROVIDER_STREAM_INVALID",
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
