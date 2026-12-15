import { createHash, randomUUID } from "node:crypto";
import { assistantBehavior } from "./assistant-behavior.js";
import { GenerationError } from "./generation-error.js";
import {
  parseGenerationRequest,
  parseIdempotencyKey,
  parseProviderEvent,
} from "./validation.js";
import { RunLifecycle, isTerminal } from "../domain/run-state.js";
import { isReasoningEffort } from "../domain/reasoning.js";
import type { ReasoningEffort } from "../domain/reasoning.js";
import type { RunStatus } from "../domain/run-state.js";
import type { GenerationDeadlines, GenerationLimits } from "./validation.js";
import type {
  AIProvider,
  GenerationEvent,
  GenerationObserver,
  GenerationRequest,
  ModelCatalog,
  RunAdmission,
} from "./contracts.js";

export interface TrustedGenerationContext {
  /** Set by trusted server composition, never read from an HTTP identity header. */
  readonly principalId: string;
  readonly idempotencyKey: unknown;
  readonly signal?: AbortSignal;
  /** Canonical submission intent hash from a trusted persistence coordinator. */
  readonly requestFingerprint?: string;
}

export class GenerationEngine {
  private readonly sessions = new Set<GenerationSession>();

  constructor(
    private readonly provider: AIProvider | undefined,
    private readonly models: ModelCatalog,
    private readonly admission: RunAdmission,
    private readonly limits: GenerationLimits,
    private readonly observer?: GenerationObserver,
    private readonly deadlinesFor?: (
      effort: ReasoningEffort | undefined,
    ) => GenerationDeadlines,
  ) {}

  resolveReasoning(
    modelId: string,
    value: unknown,
  ): ReasoningEffort | undefined {
    if (value !== undefined && !isReasoningEffort(value))
      throw new GenerationError("INVALID_REQUEST");
    if (!this.provider) throw new GenerationError("GENERATION_UNAVAILABLE");
    const capabilities = this.models.get(modelId);
    if (
      !capabilities ||
      !capabilities.streaming ||
      !capabilities.inputModalities.includes("text")
    ) {
      throw new GenerationError("UNSUPPORTED_CAPABILITY");
    }
    const { thinking } = capabilities;
    if (value === undefined)
      return thinking.kind === "effort" ? thinking.default : undefined;
    if (thinking.kind !== "effort" || !thinking.values.includes(value))
      throw new GenerationError("UNSUPPORTED_CAPABILITY");
    return value;
  }

  begin(body: unknown, context: TrustedGenerationContext): GenerationSession {
    if (
      typeof context.principalId !== "string" ||
      !context.principalId.trim() ||
      context.principalId.length > 128
    )
      throw new GenerationError("INVALID_REQUEST");
    const parsed = parseGenerationRequest(body, this.limits);
    const key = parseIdempotencyKey(context.idempotencyKey);
    const request = {
      ...parsed,
      reasoningEffort: this.resolveReasoning(
        parsed.modelId,
        parsed.reasoningEffort,
      ),
    };
    if (!this.provider) throw new GenerationError("GENERATION_UNAVAILABLE");
    const fingerprint =
      context.requestFingerprint ??
      createHash("sha256").update(JSON.stringify(request)).digest("hex");
    const release = this.admission.reserve(
      context.principalId,
      key,
      fingerprint,
    );
    const session = new GenerationSession(
      randomUUID(),
      request,
      this.provider,
      this.deadlinesFor
        ? { ...this.limits, ...this.deadlinesFor(request.reasoningEffort) }
        : this.limits,
      release,
      () => this.sessions.delete(session),
      this.observer,
      context.signal,
    );
    this.sessions.add(session);
    if (context.signal?.aborted) session.cancel();
    return session;
  }

  shutdown(): void {
    for (const session of this.sessions) session.cancel();
  }

  get activeCount(): number {
    return this.sessions.size;
  }
}

export class GenerationSession {
  private readonly lifecycle = new RunLifecycle();
  private readonly abortController = new AbortController();
  private readonly startedAt = performance.now();
  private readonly deadline: ReturnType<typeof setTimeout>;
  private stallTimer?: ReturnType<typeof setTimeout>;
  private iterator?: AsyncIterator<unknown>;
  private consumed = false;
  private finished = false;
  private sequence = 0;
  private timeoutCategory?: "overall_deadline" | "upstream_stall";
  private providerEventCount = 0;
  private progressEventCount = 0;
  private answerTextObserved = false;

  constructor(
    readonly runId: string,
    private readonly request: GenerationRequest,
    private readonly provider: AIProvider,
    private readonly limits: GenerationLimits,
    private readonly release: () => void,
    private readonly onFinish: () => void,
    private readonly observer?: GenerationObserver,
    externalSignal?: AbortSignal,
  ) {
    this.deadline = setTimeout(
      () => this.timeout("overall_deadline"),
      limits.overallTimeoutMs,
    );
    this.deadline.unref?.();
    if (externalSignal) {
      if (!externalSignal.aborted)
        externalSignal.addEventListener("abort", this.cancelFromExternal, {
          once: true,
        });
      this.externalSignal = externalSignal;
    }
  }

  private readonly cancelFromExternal = () => this.cancel();
  private externalSignal?: AbortSignal;

  get status(): RunStatus {
    return this.lifecycle.status;
  }

  private currentStatus(): RunStatus {
    return this.lifecycle.status;
  }

  cancel(): boolean {
    if (!this.lifecycle.requestCancellation()) return false;
    this.abortController.abort("cancelled");
    this.transition("cancelled");
    this.finish();
    return true;
  }

  private timeout(category: "overall_deadline" | "upstream_stall"): void {
    if (isTerminal(this.status)) return;
    this.timeoutCategory = category;
    this.transition("timed_out");
    this.abortController.abort("timeout");
    this.finish();
  }

  private transition(next: RunStatus): void {
    if (this.lifecycle.transition(next)) {
      this.record(next);
    }
  }

  private record(status: string): void {
    try {
      this.observer?.record({
        runId: this.runId,
        providerId: this.provider.id,
        status,
        durationMs: Math.round(performance.now() - this.startedAt),
        reasoningEffort: this.request.reasoningEffort,
        timeoutCategory: this.timeoutCategory,
        stallTimeoutMs: this.limits.stallTimeoutMs,
        overallTimeoutMs: this.limits.overallTimeoutMs,
        providerEventCount: this.providerEventCount,
        progressEventCount: this.progressEventCount,
        answerTextObserved: this.answerTextObserved,
      });
    } catch {
      // Telemetry failure must not strand a run reservation.
    }
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    clearTimeout(this.deadline);
    if (this.stallTimer) clearTimeout(this.stallTimer);
    this.externalSignal?.removeEventListener("abort", this.cancelFromExternal);
    this.release();
    this.onFinish();
  }

  private event<T extends Omit<GenerationEvent, "runId" | "sequence">>(
    value: T,
  ): T & { runId: string; sequence: number } {
    return { ...value, runId: this.runId, sequence: ++this.sequence };
  }

  async *events(): AsyncGenerator<GenerationEvent> {
    if (this.consumed) throw new GenerationError("DUPLICATE_REQUEST");
    this.consumed = true;
    if (this.status === "cancelled") {
      yield this.event({ type: "run.cancelled" });
      return;
    }
    if (this.status === "timed_out") {
      yield this.event({ type: "run.failed", code: "PROVIDER_TIMEOUT" });
      return;
    }
    try {
      this.transition("running");
      yield this.event({ type: "run.started" });
      if (this.currentStatus() === "cancelled") {
        yield this.event({ type: "run.cancelled" });
        return;
      }
      if (this.currentStatus() === "timed_out") {
        yield this.event({ type: "run.failed", code: "PROVIDER_TIMEOUT" });
        return;
      }
      this.iterator = this.provider
        .stream({
          ...this.request,
          messages: [assistantBehavior, ...this.request.messages],
          signal: this.abortController.signal,
        })
        [Symbol.asyncIterator]();
      let outputChars = 0;
      while (this.status === "running") {
        this.stallTimer = setTimeout(
          () => this.timeout("upstream_stall"),
          this.limits.stallTimeoutMs,
        );
        this.stallTimer.unref?.();
        const next = await nextOrAbort(
          this.iterator.next(),
          this.abortController.signal,
        );
        clearTimeout(this.stallTimer);
        this.stallTimer = undefined;
        if (next.done || this.status !== "running") break;
        if (this.providerEventCount >= this.limits.maxProviderEvents)
          throw new GenerationError("GENERATION_FAILED");
        const item = parseProviderEvent(next.value, this.limits);
        this.providerEventCount++;
        if (item.type === "progress") {
          this.progressEventCount++;
          continue;
        }
        if (item.type === "text_delta") {
          outputChars += item.text.length;
          if (outputChars > this.limits.maxOutputChars)
            throw new GenerationError("GENERATION_FAILED");
          this.answerTextObserved = true;
          yield this.event({ type: "message.delta", content: item.text });
        } else {
          yield this.event({
            type: "usage",
            ...(item.inputTokens === undefined
              ? {}
              : { inputTokens: item.inputTokens }),
            ...(item.outputTokens === undefined
              ? {}
              : { outputTokens: item.outputTokens }),
            ...(item.totalTokens === undefined
              ? {}
              : { totalTokens: item.totalTokens }),
          });
        }
      }
      if (this.status === "running") {
        this.transition("completed");
        this.finish();
        yield this.event({ type: "run.completed" });
      } else if (this.currentStatus() === "cancelled") {
        yield this.event({ type: "run.cancelled" });
      } else if (this.currentStatus() === "timed_out") {
        yield this.event({ type: "run.failed", code: "PROVIDER_TIMEOUT" });
      }
    } catch (error: unknown) {
      if (this.currentStatus() === "cancelled") {
        yield this.event({ type: "run.cancelled" });
      } else if (this.currentStatus() === "timed_out") {
        yield this.event({ type: "run.failed", code: "PROVIDER_TIMEOUT" });
      } else if (!isTerminal(this.status)) {
        const code =
          error instanceof GenerationError &&
          (error.code === "GENERATION_FAILED" ||
            error.code === "PROVIDER_AUTH_FAILED" ||
            error.code === "PROVIDER_ACCESS_DENIED" ||
            error.code === "PROVIDER_RATE_LIMITED")
            ? error.code
            : "PROVIDER_UNAVAILABLE";
        this.transition("failed");
        this.finish();
        yield this.event({ type: "run.failed", code });
      }
    } finally {
      if (!isTerminal(this.status)) {
        this.cancel();
      }
      this.finish();
      if (this.iterator?.return && this.status !== "completed") {
        void Promise.resolve(this.iterator.return()).catch(() => {
          this.record("cleanup_failed");
        });
      }
    }
  }
}

async function nextOrAbort<T>(
  pending: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) throw new Error("Generation aborted");
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(new Error("Generation aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}
