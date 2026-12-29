import { imageLimits } from "./image-policy.js";
import type { PromptImage } from "./image-policy.js";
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
import { historicalImageNotice, recentContext } from "./context-window.js";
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
    private readonly regenerationEnabled = false,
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
          ![
            "modelId",
            "text",
            "conversationId",
            "reasoningEffort",
            "regenerateAssistantId",
            "editUserMessageId",
            "attachmentIds",
          ].includes(key),
      ) ||
      typeof body.modelId !== "string" ||
      (body.conversationId !== undefined &&
        (typeof body.conversationId !== "string" ||
          !uuid.test(body.conversationId)))
    )
      throw new GenerationError("INVALID_REQUEST");
    const key = parseIdempotencyKey(keyValue);
    const conversationId =
      typeof body.conversationId === "string" ? body.conversationId : undefined;
    const targetId = body.regenerateAssistantId;
    const editId = body.editUserMessageId;
    const regenerating = targetId !== undefined;
    const ids: string[] = [];
    if (body.attachmentIds !== undefined) {
      if (
        !this.regenerationEnabled ||
        !this.repository.resolveImages ||
        regenerating ||
        !Array.isArray(body.attachmentIds) ||
        body.attachmentIds.length > imageLimits.perMessage
      )
        throw new GenerationError("INVALID_REQUEST");
      for (const id of body.attachmentIds as unknown[]) {
        if (
          typeof id !== "string" ||
          !uuid.test(id) ||
          ids.includes(id.toLowerCase())
        )
          throw new GenerationError("INVALID_REQUEST");
        ids.push(id.toLowerCase());
      }
    }
    const submittedText = typeof body.text === "string" ? body.text : "";
    if (
      editId !== undefined &&
      (regenerating ||
        !this.regenerationEnabled ||
        !this.repository.forkContext ||
        !conversationId ||
        typeof editId !== "string" ||
        !uuid.test(editId))
    )
      throw new GenerationError("INVALID_REQUEST");
    const fork =
      conversationId && typeof editId === "string"
        ? {
            conversationId,
            messageId: editId,
            maxMessages: this.limits.maxMessages - 1,
          }
        : undefined;
    if (
      regenerating
        ? !this.regenerationEnabled ||
          !conversationId ||
          typeof targetId !== "string" ||
          !uuid.test(targetId) ||
          Object.hasOwn(body, "text")
        : !submittedText.trim() ||
          submittedText.length > this.limits.maxMessageChars
    )
      throw new GenerationError("INVALID_REQUEST");
    const reasoningEffort = this.engine.resolveReasoning(
      body.modelId,
      body.reasoningEffort,
    );
    const intent = regenerating
      ? ["regenerate", conversationId, body.modelId, targetId]
      : fork
        ? ["fork", conversationId, fork.messageId, body.modelId, submittedText]
        : [conversationId ?? null, body.modelId, submittedText];
    if (reasoningEffort !== undefined) intent.push(reasoningEffort);
    if (ids.length) intent.push(...ids);
    const intentHash = createHash("sha256")
      .update(JSON.stringify(intent))
      .digest("hex");
    // Historical keys remain reserved. Omitted effort can match a legacy submission.
    const legacyHash =
      !regenerating &&
      !fork &&
      !ids.length &&
      reasoningEffort !== undefined &&
      body.reasoningEffort === undefined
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
    let text = submittedText;
    let replayImageNotice = false;
    const contextStarted = performance.now();
    let imageLoadingMs = 0;
    const recordImageLoad = (durationMs: number) => {
      imageLoadingMs += durationMs;
    };
    let images: PromptImage[] = [];
    if (ids.length) {
      const imageStarted = performance.now();
      images =
        (await this.repository.resolveImages?.(
          ownerId,
          ids,
          fork?.messageId,
        )) ?? [];
      recordImageLoad(performance.now() - imageStarted);
    }
    const latestPrompt = () => ({
      role: "user" as const,
      content:
        replayImageNotice &&
        text.length + historicalImageNotice.length <=
          this.limits.maxMessageChars
          ? text + historicalImageNotice
          : text,
      ...(images.length ? { images } : {}),
    });
    const modelBudget = this.engine.contextBudget(
      body.modelId,
      reasoningEffort,
    );
    if (conversationId) {
      try {
        const target =
          typeof targetId === "string"
            ? await this.repository.regenerationTarget(
                ownerId,
                conversationId,
                targetId,
              )
            : undefined;
        if (regenerating && !target)
          throw new GenerationError("CONVERSATION_NOT_FOUND");
        if (target) {
          text = target.content;
          if (modelBudget.supportsImages) {
            const imageStarted = performance.now();
            images =
              (await this.repository.regenerationImages?.(
                ownerId,
                target.userMessageId,
              )) ?? [];
            recordImageLoad(performance.now() - imageStarted);
          } else {
            replayImageNotice = target.hasImages === true;
          }
        }
        const selectContext = recentContext(
          latestPrompt(),
          this.limits,
          modelBudget,
        );
        history = fork
          ? ((await this.repository.forkContext?.(
              ownerId,
              fork,
              recordImageLoad,
              selectContext,
            )) ?? null)
          : await this.repository.completedContext(
              ownerId,
              conversationId,
              this.limits.maxMessages - 1,
              target?.userSequence,
              recordImageLoad,
              selectContext,
            );
      } catch (error: unknown) {
        if (error instanceof GenerationError) throw error;
        throw error instanceof PersistenceError &&
          error.code === "CONTEXT_LIMIT"
          ? new GenerationError("CONTEXT_LIMIT_EXCEEDED")
          : new GenerationError("STORAGE_UNAVAILABLE");
      }
      if (!history) throw new GenerationError("CONVERSATION_NOT_FOUND");
    } else {
      recentContext(latestPrompt(), this.limits, modelBudget);
    }
    const request = {
      modelId: body.modelId,
      reasoningEffort,
      messages: [...(history ?? []), latestPrompt()],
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
    session.recordPreparation(
      performance.now() - contextStarted - imageLoadingMs,
      imageLoadingMs,
    );
    let accepted: AcceptedRun;
    try {
      accepted = await this.repository.accept({
        ownerId,
        conversationId: fork ? undefined : conversationId,
        ...(fork ? { fork } : {}),
        ...(ids.length ? { attachmentIds: ids } : {}),
        modelId: body.modelId,
        reasoningEffort,
        text,
        ...(typeof targetId === "string"
          ? { regenerateAssistantId: targetId }
          : {}),
        key,
        requestHash: intentHash,
        runId: session.runId,
      });
    } catch (error: unknown) {
      let failure =
        error instanceof GenerationError
          ? error
          : new GenerationError(
              error instanceof PersistenceError && error.code === "NOT_FOUND"
                ? "CONVERSATION_NOT_FOUND"
                : "STORAGE_UNAVAILABLE",
            );
      if (error instanceof PersistenceError && error.code === "CONFLICT") {
        const duplicate = await this.repository
          .findIdempotency(ownerId, key)
          .catch(() => null);
        failure = new GenerationError(
          !duplicate
            ? "CONCURRENCY_LIMIT"
            : duplicate.requestHash === intentHash
              ? "DUPLICATE_REQUEST"
              : "IDEMPOTENCY_CONFLICT",
        );
      }
      session.rejectAdmission(failure.code);
      throw failure;
    }
    session.recordAcceptance();
    return {
      session,
      persistence: new RunPersistence(
        this.repository,
        session.runId,
        accepted,
        session,
      ),
    };
  }
}

/** Accumulates bounded provider output and optionally writes recovery checkpoints. */
export class RunPersistence {
  private readonly submittedAt = performance.now();
  private firstTextLatencyMs?: number;
  private content = "";
  private usage?: TerminalRecord["usage"];
  private persisted = false;
  private lastCheckpoint = -Infinity;
  private usageCheckpointed = false;

  constructor(
    private readonly repository: ConversationRepository,
    private readonly runId: string,
    private readonly accepted: AcceptedRun,
    private readonly session?: GenerationSession,
  ) {}

  async observe(
    event: GenerationEvent,
    runtimeStatus: string,
  ): Promise<GenerationEvent> {
    if (event.type === "run.started") {
      const started = performance.now();
      try {
        await this.repository.markRunning(this.runId);
      } catch (error) {
        this.session?.recordPersistence("failed", performance.now() - started);
        if (error instanceof GenerationError) throw error;
        throw new GenerationError("STORAGE_UNAVAILABLE");
      }
      return { ...event, ...this.accepted };
    }
    if (event.type === "message.delta") {
      if (event.content.trim())
        this.firstTextLatencyMs ??= Math.round(
          performance.now() - this.submittedAt,
        );
      this.content += event.content;
    }
    if (event.type === "usage")
      this.usage = {
        ...(event.reasoningTokens === undefined
          ? {}
          : { reasoningTokens: event.reasoningTokens }),
        ...(event.cachedTokens === undefined
          ? {}
          : { cachedTokens: event.cachedTokens }),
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
      this.repository.checkpoint &&
      ((event.type === "message.delta" &&
        performance.now() - this.lastCheckpoint >= 1_000) ||
        (event.type === "usage" &&
          (!this.usageCheckpointed ||
            performance.now() - this.lastCheckpoint >= 1_000)))
    ) {
      try {
        await this.repository.checkpoint({
          runId: this.runId,
          content: this.content,
          firstTextLatencyMs: this.firstTextLatencyMs,
          usage: this.usage,
        });
        this.lastCheckpoint = performance.now();
        this.usageCheckpointed = this.usage !== undefined;
      } catch {
        throw new GenerationError("STORAGE_UNAVAILABLE");
      }
    }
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
      const saved = await this.persist(
        status,
        event.type === "run.failed" ? event.code : undefined,
      );
      if (saved === "CANCELLED" && event.type !== "run.cancelled")
        return {
          type: "run.cancelled",
          runId: event.runId,
          sequence: event.sequence,
        };
    }
    return event;
  }

  async close(runtimeStatus: string, failureCode?: string): Promise<void> {
    if (this.persisted) return;
    if (runtimeStatus === "cancelled") await this.persist("CANCELLED");
    else if (runtimeStatus === "timed_out")
      await this.persist("TIMED_OUT", "PROVIDER_TIMEOUT");
    else if (runtimeStatus === "failed")
      await this.persist("FAILED", failureCode ?? "GENERATION_FAILED");
    else if (runtimeStatus === "completed") await this.persist("COMPLETED");
  }

  private async persist(
    status: TerminalRecord["status"],
    safeErrorCode?: string,
  ): Promise<boolean | "CANCELLED" | undefined> {
    if (this.persisted) return;
    const started = performance.now();
    try {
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
      this.session?.recordPersistence(
        "saved",
        performance.now() - started,
        saved === "CANCELLED" ? "cancelled" : undefined,
      );
      return saved;
    } catch (error) {
      this.session?.recordPersistence("failed", performance.now() - started);
      if (error instanceof GenerationError) throw error;
      throw new GenerationError("STORAGE_UNAVAILABLE");
    }
  }
}
