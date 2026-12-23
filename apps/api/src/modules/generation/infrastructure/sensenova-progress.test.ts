import { afterEach, describe, expect, it, vi } from "vitest";
import { GenerationEngine } from "../application/generation-engine.js";
import type {
  GenerationEvent,
  GenerationObserver,
} from "../application/contracts.js";
import { localGenerationLimits } from "../application/local-resource-policy.js";
import type { ReasoningEffort } from "../domain/reasoning.js";
import { LocalAdmission } from "./local-admission.js";
import { SenseNovaAdapter } from "./sensenova-adapter.js";
import { createSenseNovaCatalog } from "./sensenova-catalog.js";

const modelId = "sensenova-6.8-flash-lite";
const flash = "sensenova-6.9-flash";
const reasoning =
  'data: {"choices":[{"delta":{"reasoning":"private fixture reasoning"}}]}\n\n';
const answer = 'data: {"choices":[{"delta":{"content":"Visible answer"}}]}\n\n';
const usage = 'data: {"choices":[],"usage":{"completion_tokens":2}}\n\n';

function setup(
  maxProviderEvents = 100,
  localEffort?: ReasoningEffort,
  image = false,
  selectedModel = modelId,
  delayHeaders = false,
) {
  vi.useFakeTimers();
  const controller = new AbortController();
  const encoder = new TextEncoder();
  const stream = new TransformStream<Uint8Array>();
  const writer = stream.writable.getWriter();
  let sendHeaders: (() => void) | undefined;
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (delayHeaders) {
      await new Promise<void>((resolve, reject) => {
        sendHeaders = resolve;
        init?.signal?.addEventListener(
          "abort",
          () => reject(new Error("fixture aborted")),
          { once: true },
        );
      });
    }
    return new Response(stream.readable, {
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  const { catalog } = createSenseNovaCatalog(
    modelId,
    "international",
    image || selectedModel === flash,
    selectedModel === flash,
  );
  const limits = { ...localGenerationLimits, maxProviderEvents };
  const observations: Parameters<GenerationObserver["record"]>[0][] = [];
  const engine = new GenerationEngine(
    new SenseNovaAdapter(
      "fixture-key",
      selectedModel,
      "international",
      fetcher,
    ),
    {
      get(id) {
        const capability = catalog.get(id);
        // Keep exercising the dormant multimodal transport with a fixture grant.
        return capability && id === flash && image
          ? { ...capability, inputModalities: ["text", "image"] }
          : capability;
      },
    },
    new LocalAdmission(limits),
    limits,
    {
      record: (entry) => observations.push(entry),
    },
  );
  const session = engine.begin(
    {
      modelId: selectedModel,
      reasoningEffort: localEffort,
      messages: [
        {
          role: "user",
          content: "Fixture prompt",
          ...(image
            ? {
                images: [
                  { mediaType: "image/png", bytes: Uint8Array.of(1, 2, 3) },
                ],
              }
            : {}),
        },
      ],
    },
    {
      principalId: "fixture-owner",
      idempotencyKey: "fixture-key",
      signal: controller.signal,
    },
  );
  const events: GenerationEvent[] = [];
  const done = (async () => {
    for await (const event of session.events()) events.push(event);
  })();
  return {
    session,
    events,
    done,
    observations,
    controller,
    fetcher,
    engine,
    headers: () => sendHeaders?.(),
    send: (frame: string) => writer.write(encoder.encode(frame)),
  };
}

afterEach(() => vi.useRealTimers());

describe("SenseNova progress and generation deadlines", () => {
  const supported = [
    [modelId, ["none", "low", "medium", "high", "max"]],
    [flash, ["none", "low", "high", "max"]],
  ] as const;

  const contexts = supported.flatMap(([model, efforts]) =>
    efforts.flatMap((effort) => [
      { model, effort, context: "text", image: false },
      { model, effort, context: "image", image: true },
    ]),
  );
  it.each(contexts)(
    "enforces the unified 60-second idle and 120-second overall limits for $model $effort $context",
    async ({ model, effort, image }) => {
      const fixture = setup(100, effort, image, model, true);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(fixture.session.status).toBe("running");
      await vi.advanceTimersByTimeAsync(1);
      await fixture.done;
      expect(fixture.events.at(-1)).toMatchObject({
        type: "run.failed",
        code: "PROVIDER_TIMEOUT",
      });
      expect(fixture.observations.at(-1)).toMatchObject({
        modelId: model,
        reasoningEffort: effort,
        timeoutCategory: "upstream_stall",
        providerHttpStatus: undefined,
        stallTimeoutMs: 60_000,
        overallTimeoutMs: 120_000,
        progressEventCount: 0,
        answerTextObserved: false,
      });
    },
  );

  it.each([modelId, flash])(
    "records late headers and separate frame, progress and answer timing for %s",
    async (model) => {
      const fixture = setup(100, "low", true, model, true);
      await vi.advanceTimersByTimeAsync(31_000);
      fixture.headers();
      await vi.advanceTimersByTimeAsync(12_000);
      await fixture.send('data: {"choices":[{"delta":{}}]}\n\n');
      await vi.advanceTimersByTimeAsync(10_000);
      await fixture.send(reasoning);
      await vi.advanceTimersByTimeAsync(52_000);
      await fixture.send(answer);
      await fixture.send("data: [DONE]\n\n");
      await fixture.done;
      const bytes = Buffer.byteLength(
        String(fixture.fetcher.mock.calls[0]?.[1]?.body),
      );
      expect(fixture.observations.at(-1)).toMatchObject({
        status: "completed",
        providerHttpStatus: 200,
        requestBytes: bytes,
        timingsMs: {
          dispatch: 0,
          headers: 31_000,
          firstValidFrame: 43_000,
          firstReasoningProgress: 53_000,
          firstAnswer: 105_000,
          providerTerminal: 105_000,
        },
      });
    },
  );

  it("does not reset the inactivity deadline on headers or a role-only frame", async () => {
    const fixture = setup(100, "none", false, flash, true);
    await vi.advanceTimersByTimeAsync(40_000);
    fixture.headers();
    await vi.advanceTimersByTimeAsync(12_000);
    await fixture.send(
      'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n',
    );
    await vi.advanceTimersByTimeAsync(8_000);
    await fixture.done;
    expect(fixture.observations.at(-1)).toMatchObject({
      timeoutCategory: "upstream_stall",
      providerHttpStatus: 200,
      timingsMs: { headers: 40_000, firstValidFrame: 52_000 },
      providerEventCount: 0,
    });
  });

  it("accepts delayed Flash image answers after validated reasoning progress", async () => {
    const fixture = setup(100, "low", true, flash);
    await vi.advanceTimersByTimeAsync(45_000);
    await fixture.send(reasoning);
    await vi.advanceTimersByTimeAsync(45_000);
    await fixture.send(answer);
    await fixture.send("data: [DONE]\n\n");
    await fixture.done;
    expect(fixture.events.map((event) => event.type)).toEqual([
      "run.started",
      "message.delta",
      "run.completed",
    ]);
    expect(fixture.observations.at(-1)).toMatchObject({
      providerHttpStatus: 200,
      progressEventCount: 1,
      answerTextObserved: true,
    });
    expect(JSON.stringify(fixture.events)).not.toContain(
      "private fixture reasoning",
    );
  });

  it("keeps the Flash absolute deadline despite image reasoning progress", async () => {
    const fixture = setup(100, "low", true, flash);
    for (let i = 0; i < 2; i++) {
      await vi.advanceTimersByTimeAsync(45_000);
      await fixture.send(reasoning);
    }
    await vi.advanceTimersByTimeAsync(29_999);
    expect(fixture.session.status).toBe("running");
    await vi.advanceTimersByTimeAsync(1);
    await fixture.done;
    expect(fixture.observations.at(-1)).toMatchObject({
      timeoutCategory: "overall_deadline",
      progressEventCount: 2,
    });
  });
  it("cancels image processing when the local relay disconnects", async () => {
    const fixture = setup(100, "high", true);
    await vi.advanceTimersByTimeAsync(5_000);
    await fixture.send(reasoning);
    await vi.advanceTimersByTimeAsync(1);
    fixture.session.cancel("transport");
    await fixture.done;
    expect(fixture.events.at(-1)).toMatchObject({ type: "run.cancelled" });
    expect(fixture.observations.at(-1)).toMatchObject({
      cancellationSource: "transport",
      providerHttpStatus: 200,
      progressEventCount: 1,
    });
  });

  it("allows Flash-Lite image preprocessing past the previous cutoff and records only safe progress", async () => {
    const fixture = setup(100, "low", true);
    await vi.advanceTimersByTimeAsync(46_000);
    expect(fixture.session.status).toBe("running");
    await fixture.send(reasoning);
    await vi.advanceTimersByTimeAsync(20_000);
    await fixture.send(answer);
    await fixture.send("data: [DONE]\n\n");
    await fixture.done;
    expect(fixture.events.map((event) => event.type)).toEqual([
      "run.started",
      "message.delta",
      "run.completed",
    ]);
    expect(fixture.observations.at(-1)).toMatchObject({
      providerHttpStatus: 200,
      imageCount: 1,
      progressEventCount: 1,
      stallTimeoutMs: 60_000,
      overallTimeoutMs: 120_000,
    });
  });

  it("still times out a silent image stream", async () => {
    const fixture = setup(100, "low", true);
    await vi.advanceTimersByTimeAsync(60_000);
    await fixture.done;
    expect(fixture.events.at(-1)).toMatchObject({
      type: "run.failed",
      code: "PROVIDER_TIMEOUT",
    });
    expect(fixture.observations.at(-1)).toMatchObject({
      timeoutCategory: "upstream_stall",
      providerHttpStatus: 200,
      progressEventCount: 0,
    });
  });

  it("enforces the absolute image deadline even with reasoning progress", async () => {
    const fixture = setup(100, "low", true);
    for (let index = 0; index < 2; index++) {
      await vi.advanceTimersByTimeAsync(40_000);
      await fixture.send(reasoning);
    }
    await vi.advanceTimersByTimeAsync(40_000);
    await fixture.done;
    expect(fixture.observations.at(-1)).toMatchObject({
      timeoutCategory: "overall_deadline",
      progressEventCount: 2,
      answerTextObserved: false,
    });
  });

  it("delivers High's first answer after the old stall cutoff", async () => {
    const fixture = setup(100, "high");
    await vi.advanceTimersByTimeAsync(48_000);
    expect(fixture.events.map(({ type }) => type)).toEqual(["run.started"]);
    await fixture.send(answer + "data: [DONE]\n\n");
    await fixture.done;
    expect(fixture.events.map(({ type }) => type)).toEqual([
      "run.started",
      "message.delta",
      "run.completed",
    ]);
  });

  it("stops ongoing Max progress at its absolute deadline", async () => {
    const fixture = setup(100, "max");
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(30_000);
      await fixture.send(reasoning);
    }
    await vi.advanceTimersByTimeAsync(30_000);
    await fixture.done;
    expect(fixture.observations.at(-1)).toMatchObject({
      timeoutCategory: "overall_deadline",
      overallTimeoutMs: 120_000,
      progressEventCount: 3,
    });
  });
  it("survives reasoning beyond the first stall window and delivers only answer, usage and terminal events", async () => {
    const fixture = setup();
    await vi.advanceTimersByTimeAsync(10_000);
    await fixture.send(reasoning);
    await vi.advanceTimersByTimeAsync(10_000);
    await fixture.send(reasoning);
    expect(fixture.events.map(({ type }) => type)).toEqual(["run.started"]);
    await fixture.send(answer + usage + "data: [DONE]\n\n");
    await fixture.done;
    expect(
      fixture.events.map(({ type, sequence }) => [type, sequence]),
    ).toEqual([
      ["run.started", 1],
      ["message.delta", 2],
      ["usage", 3],
      ["run.completed", 4],
    ]);
    expect(fixture.events[1]).toMatchObject({ content: "Visible answer" });
    expect(fixture.events[2]).toMatchObject({ outputTokens: 2 });
    expect(fixture.observations.at(-1)).toMatchObject({
      progressEventCount: 2,
      providerEventCount: 4,
      answerTextObserved: true,
      status: "completed",
    });
    expect(
      JSON.stringify([fixture.events, fixture.observations]),
    ).not.toContain("private fixture reasoning");
  });

  it.each([
    ["silent stream", ""],
    ["heartbeat and empty data", ": ping\n\ndata:\n\n"],
    ["incomplete raw network bytes", "data: {"],
    [
      "empty choice and whitespace-only reasoning",
      'data: {"choices":[]}\n\ndata: {"choices":[{"delta":{"reasoning":"   ","content":""}}]}\n\n',
    ],
  ])("stalls at 60 seconds when there is only %s", async (_, frame) => {
    const fixture = setup();
    await vi.advanceTimersByTimeAsync(29_000);
    if (frame) await fixture.send(frame);
    await vi.advanceTimersByTimeAsync(29_000);
    if (frame) await fixture.send(frame);
    await vi.advanceTimersByTimeAsync(2_000);
    await fixture.done;
    expect(fixture.events.at(-1)).toMatchObject({
      type: "run.failed",
      code: "PROVIDER_TIMEOUT",
    });
    expect(fixture.observations.at(-1)).toMatchObject({
      timeoutCategory: "upstream_stall",
      providerEventCount: 0,
      answerTextObserved: false,
    });
  });

  it("fails malformed reasoning without yielding progress", async () => {
    const fixture = setup();
    await vi.advanceTimersByTimeAsync(10);
    await fixture.send('data: {"choices":[{"delta":{"reasoning":{}}}]}\n\n');
    await fixture.done;
    expect(fixture.events.at(-1)).toMatchObject({
      type: "run.failed",
      code: "PROVIDER_STREAM_INVALID",
    });
    expect(fixture.observations.at(-1)).toMatchObject({
      progressEventCount: 0,
      answerTextObserved: false,
    });
  });

  it("ends continuous progress at the absolute deadline without recording answer text", async () => {
    const fixture = setup();
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(20_000);
      await fixture.send(reasoning);
    }
    await vi.advanceTimersByTimeAsync(20_000);
    await fixture.done;
    expect(fixture.events.map(({ type }) => type)).toEqual([
      "run.started",
      "run.failed",
    ]);
    expect(fixture.observations.at(-1)).toMatchObject({
      timeoutCategory: "overall_deadline",
      progressEventCount: 5,
      answerTextObserved: false,
    });
    expect(fixture.engine.activeCount).toBe(0);
  });

  it("cancels during private progress and aborts the adapter signal", async () => {
    const fixture = setup();
    await vi.advanceTimersByTimeAsync(10_000);
    await fixture.send(reasoning);
    await vi.advanceTimersByTimeAsync(1);
    fixture.controller.abort();
    await fixture.done;
    expect(fixture.fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(fixture.events.map(({ type }) => type)).toEqual([
      "run.started",
      "run.cancelled",
    ]);
    expect(fixture.observations.at(-1)).toMatchObject({
      progressEventCount: 1,
      answerTextObserved: false,
    });
  });

  it("counts progress toward the existing provider-event limit", async () => {
    const fixture = setup(2);
    await vi.advanceTimersByTimeAsync(1);
    await fixture.send(reasoning.repeat(3));
    await fixture.done;
    expect(fixture.events.at(-1)).toMatchObject({
      type: "run.failed",
      code: "GENERATION_FAILED",
    });
    expect(fixture.observations.at(-1)).toMatchObject({
      providerEventCount: 2,
      progressEventCount: 2,
    });
  });
});
