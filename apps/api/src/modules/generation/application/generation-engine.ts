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
import type { GenerationLimits } from "./validation.js";
import type {
  AIProvider,
  CancellationSource,
  GenerationEvent,
  GenerationObserver,
  GenerationRequest,
  ModelCatalog,
  ProviderDiagnostic,
  ProviderFailureStage,
  ProviderFinishReason,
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
  ) {}

  contextBudget(modelId: string, effort: ReasoningEffort | undefined) {
    const model = this.models.get(modelId);
    return {
      supportsImages: model?.inputModalities.includes("image") ?? false,
      contextWindowTokens: model?.contextWindowTokens,
      completionTokens: this.provider?.outputTokenBudget?.(modelId, effort),
    };
  }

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
    if (
      parsed.messages.some((message) => message.images?.length) &&
      !this.models.get(parsed.modelId)?.inputModalities.includes("image")
    )
      throw new GenerationError("IMAGE_INPUT_UNAVAILABLE");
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
      this.limits,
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
    for (const session of this.sessions) session.cancel("executor_shutdown");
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
  private providerHttpStatus?: number;
  private failureCode?: string;
  private cancellationSource?: CancellationSource;
  private timeoutCategory?: "overall_deadline" | "upstream_stall";
  private providerEventCount = 0;
  private progressEventCount = 0;
  private answerTextObserved = false;
  private readonly timingsMs: Partial<
    Record<
      keyof Parameters<GenerationObserver["record"]>[0]["timingsMs"],
      number
    >
  > = {};
  private requestBytes?: number;
  private finishReason?: ProviderFinishReason;
  private providerFailureStage?: ProviderFailureStage;

  constructor(
    readonly runId: string,
    private readonly request: GenerationRequest,
    private readonly provider: AIProvider,
    private readonly limits: GenerationLimits,
    private readonly release: (accepted?: boolean) => void,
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

  private readonly cancelFromExternal = () => this.cancel("transport");
  private externalSignal?: AbortSignal;

  get status(): RunStatus {
    return this.lifecycle.status;
  }

  get terminalFailureCode(): string | undefined {
    return this.failureCode;
  }

  private currentStatus(): RunStatus {
    return this.lifecycle.status;
  }

  cancel(source?: CancellationSource): boolean {
    if (!this.lifecycle.requestCancellation()) return false;
    this.cancellationSource = source;
    this.abortController.abort("cancelled");
    this.transition("cancelled");
    this.finish();
    return true;
  }

  private timeout(category: "overall_deadline" | "upstream_stall"): void {
    if (isTerminal(this.status)) return;
    this.timeoutCategory = category;
    this.failureCode = "PROVIDER_TIMEOUT";
    this.transition("timed_out");
    this.abortController.abort("timeout");
    this.finish();
  }

  private transition(next: RunStatus): void {
    if (this.lifecycle.transition(next)) {
      this.record(next);
    }
  }

  private record(status: string, persistence?: "saved" | "failed"): void {
    try {
      this.observer?.record({
        runId: this.runId,
        providerId: this.provider.id,
        modelId: this.request.modelId,
        status,
        durationMs: Math.round(performance.now() - this.startedAt),
        reasoningEffort: this.request.reasoningEffort,
        providerHttpStatus: this.providerHttpStatus,
        failureCode: this.failureCode,
        cancellationSource: this.cancellationSource,
        imageCount: this.request.messages.reduce(
          (count, message) => count + (message.images?.length ?? 0),
          0,
        ),
        timeoutCategory: this.timeoutCategory,
        stallTimeoutMs: this.limits.stallTimeoutMs,
        overallTimeoutMs: this.limits.overallTimeoutMs,
        providerEventCount: this.providerEventCount,
        progressEventCount: this.progressEventCount,
        answerTextObserved: this.answerTextObserved,
        timingsMs: { ...this.timingsMs },
        requestBytes: this.requestBytes,
        finishReason: this.finishReason,
        providerFailureStage: this.providerFailureStage,
        persistence,
      });
    } catch {
      // Telemetry failure must not strand a run reservation.
    }
  }

  recordPreparation(contextMs: number, imageLoadingMs: number): void {
    this.timingsMs.context = Math.round(contextMs);
    this.timingsMs.imageLoading = Math.round(imageLoadingMs);
  }

  recordAcceptance(): void {
    this.timingsMs.acceptance = this.elapsed();
  }

  rejectAdmission(code: string): void {
    if (!isTerminal(this.status)) this.failureCode = code;
    if (!this.cancel("admission_failed")) this.release(false);
  }

  recordPersistence(
    persistence: "saved" | "failed",
    durationMs: number,
    durableStatus?: RunStatus,
  ): void {
    this.timingsMs.durableWrite = Math.round(durationMs);
    this.record(durableStatus ?? this.status, persistence);
  }

  private elapsed(): number {
    return Math.round(performance.now() - this.startedAt);
  }

  private readonly recordProvider = (diagnostic: ProviderDiagnostic): void => {
    if (this.status !== "running") return;
    const elapsed = this.elapsed();
    switch (diagnostic.type) {
      case "dispatch":
        this.requestBytes ??= diagnostic.requestBytes;
        this.timingsMs.serialization ??= diagnostic.serializationMs;
        this.timingsMs.dispatch ??= elapsed;
        break;
      case "headers":
        if (
          Number.isInteger(diagnostic.status) &&
          diagnostic.status >= 100 &&
          diagnostic.status <= 599
        ) {
          this.providerHttpStatus = diagnostic.status;
          this.timingsMs.headers ??= elapsed;
        }
        break;
      case "valid_frame":
        this.timingsMs.firstValidFrame ??= elapsed;
        break;
      case "reasoning_progress":
        this.timingsMs.firstReasoningProgress ??= elapsed;
        break;
      case "finish_reason":
        this.finishReason = diagnostic.reason;
        break;
      case "terminal":
        this.timingsMs.providerTerminal ??= elapsed;
        break;
      case "failure":
        this.providerFailureStage ??= diagnostic.stage;
        break;
    }
  };

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    clearTimeout(this.deadline);
    if (this.stallTimer) clearTimeout(this.stallTimer);
    this.externalSignal?.removeEventListener("abort", this.cancelFromExternal);
    this.release(this.cancellationSource !== "admission_failed");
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
          reportDiagnostic: this.recordProvider,
        })
        [Symbol.asyncIterator]();
      let outputChars = 0;
      let lastActivity = performance.now();
      while (this.status === "running") {
        const remaining =
          this.limits.stallTimeoutMs - (performance.now() - lastActivity);
        if (remaining <= 0) {
          this.timeout("upstream_stall");
          break;
        }
        this.stallTimer = setTimeout(
          () => this.timeout("upstream_stall"),
          remaining,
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
        if (item.type !== "text_delta" || item.text.trim())
          lastActivity = performance.now();
        if (item.type === "progress") {
          this.progressEventCount++;
          this.timingsMs.firstReasoningProgress ??= this.elapsed();
          continue;
        }
        if (item.type === "text_delta") {
          outputChars += item.text.length;
          if (outputChars > this.limits.maxOutputChars)
            throw new GenerationError("GENERATION_FAILED");
          if (item.text.trim()) {
            this.answerTextObserved = true;
            this.timingsMs.firstAnswer ??= this.elapsed();
          }
          yield this.event({ type: "message.delta", content: item.text });
        } else {
          yield this.event(item);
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
            error.code === "PROVIDER_REQUEST_REJECTED" ||
            error.code === "PROVIDER_STREAM_INVALID" ||
            error.code === "OUTPUT_LIMIT_REACHED" ||
            error.code === "CONTENT_FILTERED" ||
            error.code === "UNSUPPORTED_TOOL_CALL" ||
            error.code === "NO_ANSWER" ||
            error.code === "PROVIDER_AUTH_FAILED" ||
            error.code === "PROVIDER_ACCESS_DENIED" ||
            error.code === "PROVIDER_RATE_LIMITED")
            ? error.code
            : "PROVIDER_UNAVAILABLE";
        this.failureCode = code;
        this.transition("failed");
        this.finish();
        yield this.event({ type: "run.failed", code });
      }
    } finally {
      if (!isTerminal(this.status)) {
        this.cancel("stream_cleanup");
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
