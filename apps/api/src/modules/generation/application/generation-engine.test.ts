import { afterEach, describe, expect, it, vi } from "vitest";
import { GenerationEngine } from "./generation-engine.js";
import { parseGenerationLimits } from "./validation.js";
import { LocalAdmission } from "../infrastructure/local-admission.js";
import type {
  AIProvider,
  GenerationEvent,
  GenerationObserver,
  ModelCapabilities,
} from "./contracts.js";
import type { GenerationLimits } from "./validation.js";

const request = {
  modelId: "fixture-text",
  messages: [{ role: "user", content: "private fixture input" }],
};
const capabilities: ModelCapabilities = {
  streaming: true,
  inputModalities: ["text"],
  thinking: { kind: "unverified" },
};
const successProvider: AIProvider = {
  id: "fixture-provider",
  async *stream() {
    yield { type: "text_delta", text: "First " };
    yield { type: "text_delta", text: "second" };
    yield { type: "usage", outputTokens: 2 };
  },
};

function harness(
  options: {
    provider?: AIProvider;
    noProvider?: boolean;
    limits?: Partial<GenerationLimits>;
    observer?: GenerationObserver;
  } = {},
) {
  const limits = parseGenerationLimits(options.limits);
  const admission = new LocalAdmission(limits);
  const engine = new GenerationEngine(
    options.noProvider ? undefined : (options.provider ?? successProvider),
    { get: (id) => (id === "fixture-text" ? capabilities : undefined) },
    admission,
    limits,
    options.observer,
  );
  const begin = (
    key = "request_1234",
    body: unknown = request,
    signal?: AbortSignal,
  ) =>
    engine.begin(body, {
      principalId: "trusted-fixture",
      idempotencyKey: key,
      signal,
    });
  return { engine, admission, begin };
}

async function collect(
  events: AsyncIterable<GenerationEvent>,
): Promise<GenerationEvent[]> {
  const collected: GenerationEvent[] = [];
  for await (const event of events) collected.push(event);
  return collected;
}

afterEach(() => vi.useRealTimers());

describe("generation engine", () => {
  it("streams ordered deltas and optional usage, then releases resources", async () => {
    const observed: string[] = [];
    const { engine, admission, begin } = harness({
      observer: { record: ({ status }) => observed.push(status) },
    });
    const session = begin();
    const events = await collect(session.events());
    expect(events.map((event) => event.type)).toEqual([
      "run.started",
      "message.delta",
      "message.delta",
      "usage",
      "run.completed",
    ]);
    expect(events.map((event) => event.sequence)).toEqual([1, 2, 3, 4, 5]);
    expect(events.find((event) => event.type === "usage")).toMatchObject({
      outputTokens: 2,
    });
    expect(events.find((event) => event.type === "usage")).not.toHaveProperty(
      "inputTokens",
    );
    expect(session.status).toBe("completed");
    expect(session.cancel()).toBe(false);
    expect(engine.activeCount).toBe(0);
    expect(admission.activeCount).toBe(0);
    expect(observed).toEqual(["running", "completed"]);
    expect(JSON.stringify(observed)).not.toContain("private fixture input");
  });

  it("fails closed without a configured provider or verified model", () => {
    expect(() => harness({ noProvider: true }).begin()).toThrow(
      "Generation is unavailable",
    );
    expect(() =>
      harness().begin("request_1234", { ...request, modelId: "unverified" }),
    ).toThrow("Model capability is unavailable");
    expect(() => harness().begin("bad key")).toThrow(
      "Invalid generation request",
    );
  });

  it("rejects duplicate and conflicting keys without re-running a provider", async () => {
    const { begin } = harness();
    const session = begin();
    expect(() => begin()).toThrow("already submitted");
    expect(() =>
      begin("request_1234", {
        ...request,
        messages: [{ role: "user", content: "different" }],
      }),
    ).toThrow("conflicts");
    await collect(session.events());
    expect(() => begin()).toThrow("already submitted");
  });

  it("cancels before streaming and makes repeated cancellation safe", async () => {
    const { begin, admission, engine } = harness();
    const session = begin();
    expect(session.cancel()).toBe(true);
    expect(session.cancel()).toBe(false);
    expect(
      (await collect(session.events())).map((event) => event.type),
    ).toEqual(["run.cancelled"]);
    expect(admission.activeCount).toBe(0);
    expect(engine.activeCount).toBe(0);
  });

  it("handles an already-aborted external signal", async () => {
    const abort = new AbortController();
    abort.abort();
    const { begin, engine, admission } = harness();
    const session = begin("request_1234", request, abort.signal);
    expect(session.status).toBe("cancelled");
    expect(
      (await collect(session.events())).map((event) => event.type),
    ).toEqual(["run.cancelled"]);
    expect(engine.activeCount).toBe(0);
    expect(admission.activeCount).toBe(0);
  });

  it("cancels an active provider through AbortSignal and never completes it", async () => {
    let sawAbort = false;
    const provider: AIProvider = {
      id: "fixture-provider",
      async *stream({ signal }) {
        yield { type: "text_delta", text: "partial" };
        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            sawAbort = true;
            resolve();
          } else
            signal.addEventListener(
              "abort",
              () => {
                sawAbort = true;
                resolve();
              },
              { once: true },
            );
        });
      },
    };
    const { begin, admission } = harness({ provider });
    const session = begin();
    const iterator = session.events();
    expect((await iterator.next()).value?.type).toBe("run.started");
    expect((await iterator.next()).value?.type).toBe("message.delta");
    const pending = iterator.next();
    expect(session.cancel()).toBe(true);
    expect((await pending).value?.type).toBe("run.cancelled");
    expect((await iterator.next()).done).toBe(true);
    expect(sawAbort).toBe(true);
    expect(admission.activeCount).toBe(0);
  });

  it("treats completion before cancellation as final", async () => {
    const session = harness().begin();
    await collect(session.events());
    expect(session.cancel()).toBe(false);
    expect(session.status).toBe("completed");
  });

  it.each([
    {
      name: "before content",
      provider: {
        id: "fixture-provider",
        async *stream() {
          throw new Error("raw secret provider error");
          yield undefined;
        },
      },
    },
    {
      name: "after content",
      provider: {
        id: "fixture-provider",
        async *stream() {
          yield { type: "text_delta", text: "partial" };
          throw new Error("raw secret provider error");
        },
      },
    },
    {
      name: "malformed event",
      provider: {
        id: "fixture-provider",
        async *stream() {
          yield { type: "reasoning", text: "private" };
        },
      },
    },
  ])("returns safe failure for $name", async ({ provider }) => {
    const { begin, admission } = harness({ provider });
    const events = await collect(begin().events());
    expect(events.at(-1)).toMatchObject({ type: "run.failed" });
    expect(JSON.stringify(events)).not.toContain("raw secret");
    expect(JSON.stringify(events)).not.toContain("private");
    expect(admission.activeCount).toBe(0);
  });

  it("times out a stalled provider even if it ignores abort", async () => {
    vi.useFakeTimers();
    const provider: AIProvider = {
      id: "fixture-provider",
      async *stream() {
        await new Promise<never>(() => {});
        yield undefined;
      },
    };
    const { begin, admission } = harness({
      provider,
      limits: { overallTimeoutMs: 20, stallTimeoutMs: 10 },
    });
    const session = begin();
    const iterator = session.events();
    await iterator.next();
    const pending = iterator.next();
    await vi.advanceTimersByTimeAsync(10);
    expect((await pending).value).toMatchObject({
      type: "run.failed",
      code: "PROVIDER_TIMEOUT",
    });
    expect(session.status).toBe("timed_out");
    expect(admission.activeCount).toBe(0);
    await iterator.return(undefined);
  });

  it("does not invoke a provider after timing out while the started event is pending", async () => {
    vi.useFakeTimers();
    let invoked = false;
    const provider: AIProvider = {
      id: "fixture-provider",
      async *stream() {
        invoked = true;
        yield { type: "text_delta", text: "late" };
      },
    };
    const { begin, admission } = harness({
      provider,
      limits: { overallTimeoutMs: 10, stallTimeoutMs: 10 },
    });
    const session = begin();
    const iterator = session.events();
    expect((await iterator.next()).value?.type).toBe("run.started");
    await vi.advanceTimersByTimeAsync(10);
    expect((await iterator.next()).value).toMatchObject({
      type: "run.failed",
      code: "PROVIDER_TIMEOUT",
    });
    expect((await iterator.next()).done).toBe(true);
    expect(invoked).toBe(false);
    expect(admission.activeCount).toBe(0);
  });

  it("releases an admitted run that is never consumed", async () => {
    vi.useFakeTimers();
    const { begin, admission, engine } = harness({
      limits: { overallTimeoutMs: 10, stallTimeoutMs: 10 },
    });
    const session = begin();
    await vi.advanceTimersByTimeAsync(10);
    expect(session.status).toBe("timed_out");
    expect(admission.activeCount).toBe(0);
    expect(engine.activeCount).toBe(0);
    expect(
      (await collect(session.events())).map((event) => event.type),
    ).toEqual(["run.failed"]);
  });

  it("enforces local concurrency and request quota at admission", () => {
    const { begin } = harness({
      limits: { maxConcurrent: 1, maxRequestsPerWindow: 1 },
    });
    const first = begin();
    expect(() => begin("request_5678")).toThrow("Too many active");
    first.cancel();
    expect(() => begin("request_5678")).toThrow("quota exceeded");
  });

  it("bounds output and releases reservations on malformed provider data", async () => {
    const { begin, admission } = harness({ limits: { maxOutputChars: 5 } });
    const events = await collect(begin().events());
    expect(events.at(-1)).toMatchObject({
      type: "run.failed",
      code: "GENERATION_FAILED",
    });
    expect(admission.activeCount).toBe(0);
  });

  it("bounds usage-only event floods and tolerates telemetry failures", async () => {
    const flood: AIProvider = {
      id: "fixture-provider",
      async *stream() {
        yield { type: "usage", outputTokens: 1 };
        yield { type: "usage", outputTokens: 2 };
        yield { type: "usage", outputTokens: 3 };
      },
    };
    const { begin, admission } = harness({
      provider: flood,
      limits: { maxProviderEvents: 2 },
      observer: {
        record: () => {
          throw new Error("telemetry offline");
        },
      },
    });
    const events = await collect(begin().events());
    expect(events.at(-1)).toMatchObject({
      type: "run.failed",
      code: "GENERATION_FAILED",
    });
    expect(admission.activeCount).toBe(0);
  });

  it("cancels all local sessions on shutdown", () => {
    const { engine, begin, admission } = harness();
    const first = begin("request_1234");
    const second = begin("request_5678");
    engine.shutdown();
    expect([first.status, second.status]).toEqual(["cancelled", "cancelled"]);
    expect(engine.activeCount).toBe(0);
    expect(admission.activeCount).toBe(0);
  });
});
