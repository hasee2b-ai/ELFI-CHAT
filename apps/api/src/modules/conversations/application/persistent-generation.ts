import { createHash } from "node:crypto";
import { GenerationError } from "../../generation/application/generation-error.js";
import {
  parseGenerationRequest,
  parseIdempotencyKey,
} from "../../generation/application/validation.js";
import type { GenerationLimits } from "../../generation/application/validation.js";
import type { GenerationEvent } from "../../generation/application/contracts.js";
import type {
  GenerationEngine,
  GenerationSession,
} from "../../generation/application/generation-engine.js";
import { PersistenceError } from "./contracts.js";
import type {
  AcceptedRun,
  ConversationRepository,
  TerminalRecord,
} from "./contracts.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class PersistentGeneration {
  constructor(
    private readonly repository: ConversationRepository,
    private readonly engine: GenerationEngine,
    private readonly limits: GenerationLimits,
  ) {}

  async begin(
    body: unknown,
    ownerId: string,
    keyValue: unknown,
  ): Promise<{ session: GenerationSession; persistence: RunPersistence }> {
    if (
      !isRecord(body) ||
      Object.keys(body).some(
        (key) =>
          !["modelId", "text", "conversationId", "reasoningEffort"].includes(
            key,
          ),
      ) ||
      typeof body.modelId !== "string" ||
      typeof body.text !== "string" ||
      !body.text.trim() ||
      body.text.length > this.limits.maxMessageChars ||
      (body.conversationId !== undefined &&
        (typeof body.conversationId !== "string" ||
          !uuid.test(body.conversationId)))
    )
      throw new GenerationError("INVALID_REQUEST");
    const key = parseIdempotencyKey(keyValue);
    const conversationId =
      typeof body.conversationId === "string" ? body.conversationId : undefined;
    const reasoningEffort = this.engine.resolveReasoning(
      body.modelId,
      body.reasoningEffort,
    );
    const intent = [conversationId ?? null, body.modelId, body.text];
    if (reasoningEffort !== undefined) intent.push(reasoningEffort);
    const intentHash = createHash("sha256")
      .update(JSON.stringify(intent))
      .digest("hex");
    // Historical keys remain reserved. Omitted effort can match a legacy submission.
    const legacyHash =
      reasoningEffort !== undefined && body.reasoningEffort === undefined
        ? createHash("sha256")
            .update(JSON.stringify(intent.slice(0, 3)))
            .digest("hex")
        : undefined;
    const existing = await this.repository
      .findIdempotency(ownerId, key)
      .catch(() => {
        throw new GenerationError("STORAGE_UNAVAILABLE");
      });
    if (existing)
      throw new GenerationError(
        existing.requestHash === intentHash ||
          existing.requestHash === legacyHash
          ? "DUPLICATE_REQUEST"
          : "IDEMPOTENCY_CONFLICT",
      );
    let history: Awaited<
      ReturnType<ConversationRepository["completedContext"]>
    > = [];
    if (conversationId) {
      try {
        history = await this.repository.completedContext(
          ownerId,
          conversationId,
          this.limits.maxMessages - 1,
        );
      } catch (error: unknown) {
        throw error instanceof PersistenceError &&
          error.code === "CONTEXT_LIMIT"
          ? new GenerationError("CONTEXT_LIMIT_EXCEEDED")
          : new GenerationError("STORAGE_UNAVAILABLE");
      }
      if (!history) throw new GenerationError("CONVERSATION_NOT_FOUND");
    }
    const request = {
      modelId: body.modelId,
      reasoningEffort,
      messages: [
        ...(history ?? []),
        { role: "user" as const, content: body.text },
      ],
    };
    try {
      parseGenerationRequest(request, this.limits);
    } catch {
      throw new GenerationError("CONTEXT_LIMIT_EXCEEDED");
    }
    const session = this.engine.begin(request, {
      principalId: ownerId,
      idempotencyKey: key,
      requestFingerprint: intentHash,
    });
    let accepted: AcceptedRun;
    try {
      accepted = await this.repository.accept({
        ownerId,
        conversationId,
        modelId: body.modelId,
        reasoningEffort,
        text: body.text,
        key,
        requestHash: intentHash,
        runId: session.runId,
      });
    } catch (error: unknown) {
      session.cancel();
      if (error instanceof GenerationError) throw error;
      if (error instanceof PersistenceError && error.code === "NOT_FOUND")
        throw new GenerationError("CONVERSATION_NOT_FOUND");
      if (error instanceof PersistenceError && error.code === "CONFLICT") {
        const duplicate = await this.repository
          .findIdempotency(ownerId, key)
          .catch(() => null);
        if (duplicate)
          throw new GenerationError(
            duplicate.requestHash === intentHash
              ? "DUPLICATE_REQUEST"
              : "IDEMPOTENCY_CONFLICT",
          );
        throw new GenerationError("CONCURRENCY_LIMIT");
      }
      throw new GenerationError("STORAGE_UNAVAILABLE");
    }
    return {
      session,
      persistence: new RunPersistence(this.repository, session.runId, accepted),
    };
  }
}

/** Accumulates bounded provider output; only lifecycle boundaries write to PostgreSQL. */
export class RunPersistence {
  private readonly submittedAt = performance.now();
  private firstTextLatencyMs?: number;
  private content = "";
  private usage?: TerminalRecord["usage"];
  private persisted = false;

  constructor(
    private readonly repository: ConversationRepository,
    private readonly runId: string,
    private readonly accepted: AcceptedRun,
  ) {}

  async observe(
    event: GenerationEvent,
    runtimeStatus: string,
  ): Promise<GenerationEvent> {
    if (event.type === "run.started") {
      await this.repository.markRunning(this.runId);
      return { ...event, ...this.accepted };
    }
    if (event.type === "message.delta") {
      this.firstTextLatencyMs ??= Math.round(
        performance.now() - this.submittedAt,
      );
      this.content += event.content;
    }
    if (event.type === "usage")
      this.usage = {
        ...(event.inputTokens === undefined
          ? {}
          : { inputTokens: event.inputTokens }),
        ...(event.outputTokens === undefined
          ? {}
          : { outputTokens: event.outputTokens }),
        ...(event.totalTokens === undefined
          ? {}
          : { totalTokens: event.totalTokens }),
      };
    if (
      event.type === "run.completed" ||
      event.type === "run.cancelled" ||
      event.type === "run.failed"
    ) {
      const status: TerminalRecord["status"] =
        event.type === "run.completed"
          ? "COMPLETED"
          : event.type === "run.cancelled"
            ? "CANCELLED"
            : runtimeStatus === "timed_out"
              ? "TIMED_OUT"
              : "FAILED";
      await this.persist(
        status,
        event.type === "run.failed" ? event.code : undefined,
      );
    }
    return event;
  }

  async close(runtimeStatus: string): Promise<void> {
    if (this.persisted) return;
    if (runtimeStatus === "cancelled") await this.persist("CANCELLED");
    else if (runtimeStatus === "timed_out")
      await this.persist("TIMED_OUT", "PROVIDER_TIMEOUT");
    else if (runtimeStatus === "failed")
      await this.persist("FAILED", "GENERATION_FAILED");
    else if (runtimeStatus === "completed") await this.persist("COMPLETED");
  }

  private async persist(
    status: TerminalRecord["status"],
    safeErrorCode?: string,
  ): Promise<void> {
    if (this.persisted) return;
    const saved = await this.repository.finish({
      runId: this.runId,
      status,
      content: this.content,
      safeErrorCode,
      firstTextLatencyMs: this.firstTextLatencyMs,
      totalDurationMs: Math.round(performance.now() - this.submittedAt),
      usage: this.usage,
    });
    if (!saved) throw new GenerationError("STORAGE_UNAVAILABLE");
    this.persisted = true;
  }
}
