import { afterEach, describe, expect, it, vi } from "vitest";
import { GenerationEngine } from "../application/generation-engine.js";
import type {
  GenerationEvent,
  GenerationObserver,
} from "../application/contracts.js";
import { parseGenerationLimits } from "../application/validation.js";
import { localReasoningDeadlines } from "../application/local-resource-policy.js";
import type { ReasoningEffort } from "../domain/reasoning.js";
import { LocalAdmission } from "./local-admission.js";
import { SenseNovaAdapter } from "./sensenova-adapter.js";
import { createSenseNovaCatalog } from "./sensenova-catalog.js";

const modelId = "sensenova-6.8-flash-lite";
const reasoning =
  'data: {"choices":[{"delta":{"reasoning":"private fixture reasoning"}}]}\n\n';
const answer = 'data: {"choices":[{"delta":{"content":"Visible answer"}}]}\n\n';
const usage = 'data: {"choices":[],"usage":{"completion_tokens":2}}\n\n';

function setup(maxProviderEvents = 100, localEffort?: ReasoningEffort) {
  vi.useFakeTimers();
  const controller = new AbortController();
  const encoder = new TextEncoder();
  const stream = new TransformStream<Uint8Array>();
  const writer = stream.writable.getWriter();
  const fetcher = vi.fn<typeof fetch>(
    async () =>
      new Response(stream.readable, {
        headers: { "Content-Type": "text/event-stream" },
      }),
  );
  const { catalog } = createSenseNovaCatalog(modelId, "international");
  const limits = parseGenerationLimits({
    overallTimeoutMs: 60_000,
    stallTimeoutMs: 15_000,
    maxProviderEvents,
  });
  const observations: Parameters<GenerationObserver["record"]>[0][] = [];
  const engine = new GenerationEngine(
    new SenseNovaAdapter("fixture-key", modelId, "international", fetcher),
    catalog,
    new LocalAdmission(limits),
    limits,
    {
      record: (entry) => observations.push(entry),
    },
    localEffort === undefined ? undefined : localReasoningDeadlines,
  );
  const session = engine.begin(
    {
      modelId,
      reasoningEffort: localEffort,
      messages: [{ role: "user", content: "Fixture prompt" }],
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
    send: (frame: string) => writer.write(encoder.encode(frame)),
  };
}

afterEach(() => vi.useRealTimers());

describe("SenseNova progress and generation deadlines", () => {
  it.each([
    ["none", 15_000, 60_000],
    ["low", 15_000, 60_000],
    ["medium", 15_000, 60_000],
    ["high", 30_000, 90_000],
    ["max", 45_000, 120_000],
  ] as const)(
    "enforces the %s silent-stream limit",
    async (effort, stallTimeoutMs, overallTimeoutMs) => {
      const fixture = setup(100, effort);
      await vi.advanceTimersByTimeAsync(stallTimeoutMs - 1);
      expect(fixture.session.status).toBe("running");
      await vi.advanceTimersByTimeAsync(1);
      await fixture.done;
      expect(fixture.events.at(-1)).toMatchObject({
        type: "run.failed",
        code: "PROVIDER_TIMEOUT",
      });
      expect(fixture.observations.at(-1)).toMatchObject({
        reasoningEffort: effort,
        timeoutCategory: "upstream_stall",
        stallTimeoutMs,
        overallTimeoutMs,
      });
    },
  );

  it("delivers High's first answer after the old stall cutoff", async () => {
    const fixture = setup(100, "high");
    await vi.advanceTimersByTimeAsync(22_000);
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
    [
      "empty choice and whitespace-only reasoning",
      'data: {"choices":[]}\n\ndata: {"choices":[{"delta":{"reasoning":"   ","content":""}}]}\n\n',
    ],
  ])("stalls at 15 seconds when there is only %s", async (_, frame) => {
    const fixture = setup();
    await vi.advanceTimersByTimeAsync(7_000);
    if (frame) await fixture.send(frame);
    await vi.advanceTimersByTimeAsync(7_000);
    if (frame) await fixture.send(frame);
    await vi.advanceTimersByTimeAsync(1_000);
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
      code: "GENERATION_FAILED",
    });
    expect(fixture.observations.at(-1)).toMatchObject({
      progressEventCount: 0,
      answerTextObserved: false,
    });
  });

  it("ends continuous progress at the absolute deadline without recording answer text", async () => {
    const fixture = setup();
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(10_000);
      await fixture.send(reasoning);
    }
    await vi.advanceTimersByTimeAsync(10_000);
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
