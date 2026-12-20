import { describe, expect, it, vi } from "vitest";
import {
  LocalChatService,
  loadLocalModels,
  parseLocalEvent,
} from "./local-chat-service";
import type { ChatEvent } from "../types";

const options = {
  modelId: "sensenova-6.8-flash-lite",
  messages: [{ role: "user" as const, content: "fixture question" }],
  signal: new AbortController().signal,
};

function frames(chunks: readonly string[]): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );
}

describe("local ChatService transport", () => {
  it("formats a long account allowance wait in hours and minutes", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: { code: "QUOTA_EXCEEDED" } },
        { status: 429, headers: { "Retry-After": "8099" } },
      ),
    );
    await expect(
      new LocalChatService(fetcher, true).submit(
        "fixture question",
        () => {},
        options,
      ),
    ).rejects.toThrow("Request allowance used. Try again in 2h 15m.");
  });

  it("keeps provider 429 feedback separate from local quota countdowns", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json(
        {
          error: { code: "PROVIDER_RATE_LIMITED" },
        },
        { status: 429, headers: { "Retry-After": "36000" } },
      ),
    );
    await expect(
      new LocalChatService(fetcher, true).submit(
        "fixture question",
        () => {},
        options,
      ),
    ).rejects.toThrow(
      "The AI provider is limiting requests. Try again later. Error code: PROVIDER_RATE_LIMITED.",
    );
  });

  it("streams ordered versioned events and retains real usage values", async () => {
    const runId = "fixture-run";
    const events = [
      { version: 1, type: "run.started", runId, sequence: 1 },
      {
        version: 1,
        type: "message.delta",
        runId,
        sequence: 2,
        content: "Hello ",
      },
      {
        version: 1,
        type: "message.delta",
        runId,
        sequence: 3,
        content: "world",
      },
      {
        version: 1,
        type: "usage",
        runId,
        sequence: 4,
        inputTokens: 3,
        outputTokens: 7,
        totalTokens: 10,
      },
      { version: 1, type: "run.completed", runId, sequence: 5 },
    ];
    const wire = events
      .map((event) => `data: ${JSON.stringify(event)}\n\n`)
      .join("");
    const fetcher = vi.fn<typeof fetch>(async () =>
      frames([wire.slice(0, 17), wire.slice(17)]),
    );
    const received: ChatEvent[] = [];
    await new LocalChatService(fetcher).submit(
      "fixture question",
      (event) => received.push(event),
      options,
    );
    expect(received.map((event) => event.type)).toEqual([
      "accepted",
      "delta",
      "delta",
      "usage",
      "completed",
    ]);
    expect(received.find((event) => event.type === "usage")).toMatchObject({
      inputTokens: 3,
      outputTokens: 7,
      totalTokens: 10,
    });
    const request = fetcher.mock.calls[0]?.[1];
    expect(request?.credentials).toBe("include");
    expect(String(request?.body)).toContain("fixture question");
    expect(String(request?.body)).not.toContain("apiKey");
  });

  it("rejects out-of-order, unknown, and malformed events", async () => {
    expect(() =>
      parseLocalEvent({
        version: 1,
        type: "invented",
        runId: "r",
        sequence: 1,
      }),
    ).toThrow();
    expect(() =>
      parseLocalEvent({
        version: 1,
        type: "usage",
        runId: "r",
        sequence: 1,
        inputTokens: -1,
      }),
    ).toThrow();
    const wire = `data: ${JSON.stringify({ version: 1, type: "run.started", runId: "r", sequence: 2 })}\n\n`;
    const received: ChatEvent[] = [];
    const fetcher = vi.fn<typeof fetch>(async () => frames([wire]));
    await expect(
      new LocalChatService(fetcher).submit(
        "fixture question",
        (event) => received.push(event),
        options,
      ),
    ).rejects.toThrow("Response order was invalid.");
    expect(received).toEqual([{ type: "accepted" }]);
  });

  it("requires one start event before deltas", async () => {
    for (const events of [
      [
        {
          version: 1,
          type: "message.delta",
          runId: "r",
          sequence: 1,
          content: "bad",
        },
      ],
      [
        { version: 1, type: "run.started", runId: "r", sequence: 1 },
        { version: 1, type: "run.started", runId: "r", sequence: 2 },
      ],
    ]) {
      const wire = events
        .map((event) => `data: ${JSON.stringify(event)}\n\n`)
        .join("");
      const fetcher = vi.fn<typeof fetch>(async () => frames([wire]));
      await expect(
        new LocalChatService(fetcher).submit(
          "fixture question",
          () => undefined,
          options,
        ),
      ).rejects.toThrow("Response order was invalid.");
    }
  });

  it("recovers a saved timeout without resubmitting an interrupted account run", async () => {
    const id = "c3202a1f-633d-45e2-8b0a-40587420b2a0";
    const started = `data: ${JSON.stringify({ version: 1, type: "run.started", runId: id, sequence: 1 })}\n\n`;
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(frames([started]))
      .mockResolvedValueOnce(
        Response.json({
          id,
          status: "TIMED_OUT",
          safeErrorCode: "PROVIDER_TIMEOUT",
        }),
      );
    await expect(
      new LocalChatService(fetcher, true).submit(
        "fixture question",
        () => {},
        options,
      ),
    ).rejects.toThrow("PROVIDER_TIMEOUT");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1]?.[0]).toMatch(new RegExp(`/runs/${id}$`));
    expect(fetcher.mock.calls[1]?.[1]?.method).toBeUndefined();
  });

  it("does not accept malformed catalog metadata or missing model selection", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({
        models: [
          {
            id: "bad",
            name: "Bad",
            preview: false,
            thinking: { kind: "effort", values: ["invented"] },
          },
        ],
      }),
    );
    await expect(loadLocalModels(fetcher)).rejects.toThrow("invalid");
    await expect(
      new LocalChatService(fetcher).submit("fixture question", () => undefined),
    ).rejects.toThrow("model");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("keeps pre-acceptance rejection distinct from a streamed failure", async () => {
    const fetcher = vi.fn<typeof fetch>(
      async () => new Response("denied", { status: 401 }),
    );
    const received: ChatEvent[] = [];
    await expect(
      new LocalChatService(fetcher).submit(
        "fixture question",
        (event) => received.push(event),
        options,
      ),
    ).rejects.toThrow("expired");
    expect(received).toEqual([]);
  });

  it("maps a streamed failure code to a safe explanation without echoing unknown codes", async () => {
    for (const [code, expected] of [
      ["PROVIDER_RATE_LIMITED", "AI provider is limiting requests"],
      ["UPSTREAM_PRIVATE_DETAIL", "Response unavailable"],
      ["__proto__", "Response unavailable"],
    ]) {
      const wire = [
        { version: 1, type: "run.started", runId: "r", sequence: 1 },
        { version: 1, type: "run.failed", runId: "r", sequence: 2, code },
      ]
        .map((event) => `data: ${JSON.stringify(event)}\n\n`)
        .join("");
      const received: ChatEvent[] = [];
      await new LocalChatService(async () => frames([wire])).submit(
        "fixture question",
        (event) => received.push(event),
        options,
      );
      const failure = received.find((event) => event.type === "failed");
      expect(failure).toMatchObject({ type: "failed" });
      if (failure?.type !== "failed") throw new Error("Expected failure");
      expect(failure.reason).toContain(expected);
      if (code === "UPSTREAM_PRIVATE_DETAIL" || code === "__proto__")
        expect(failure.reason).not.toContain(code);
    }
  });
});
