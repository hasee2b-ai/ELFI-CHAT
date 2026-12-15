import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { GenerationEngine } from "../../generation/application/generation-engine.js";
import { parseGenerationLimits } from "../../generation/application/validation.js";
import { LocalAdmission } from "../../generation/infrastructure/local-admission.js";
import { PersistentGeneration } from "./persistent-generation.js";
import { PersistenceError } from "./contracts.js";
import type { ConversationRepository } from "./contracts.js";
import type {
  AIProvider,
  GenerationMessage,
} from "../../generation/application/contracts.js";

const ownerId = "11111111-1111-4111-8111-111111111111";
const conversationId = "22222222-2222-4222-8222-222222222222";

function harness(
  options: {
    history?: GenerationMessage[];
    acceptError?: Error;
    existingHash?: string;
  } = {},
) {
  const calls = vi.fn();
  const provider: AIProvider = {
    id: "fixture",
    async *stream(input) {
      calls(input.messages);
      yield { type: "text_delta", text: "fixture text" };
      yield { type: "usage", inputTokens: 3 };
    },
  };
  const limits = parseGenerationLimits({ maxConcurrent: 1 });
  const engine = new GenerationEngine(
    provider,
    {
      get: () => ({
        streaming: true,
        inputModalities: ["text"],
        thinking: { kind: "unverified" },
      }),
    },
    new LocalAdmission(limits),
    limits,
  );
  const accept = vi.fn(async () => {
    if (options.acceptError) throw options.acceptError;
    return {
      conversationId,
      userMessageId: randomUUID(),
      assistantMessageId: randomUUID(),
    };
  });
  const finish = vi.fn(async () => true);
  const repository: ConversationRepository = {
    async ensureLocalPrincipal() {},
    async list() {
      return { items: [] };
    },
    async get() {
      return null;
    },
    async completedContext() {
      return options.history ?? [];
    },
    async findIdempotency() {
      return options.existingHash
        ? { requestHash: options.existingHash }
        : null;
    },
    accept,
    async markRunning() {},
    finish,
    async recoverInterrupted() {
      return 0;
    },
    async close() {},
  };
  return {
    service: new PersistentGeneration(repository, engine, limits),
    engine,
    calls,
    accept,
    finish,
  };
}

describe("persistent generation coordinator", () => {
  it("uses trusted stored context and persists one terminal outcome with actual usage", async () => {
    const app = harness({
      history: [
        { role: "user", content: "earlier" },
        { role: "assistant", content: "earlier answer" },
      ],
    });
    const prepared = await app.service.begin(
      { modelId: "fixture", text: "new question", conversationId },
      ownerId,
      "fixture_key_1234",
    );
    const types: string[] = [];
    for await (const event of prepared.session.events()) {
      const mapped = await prepared.persistence.observe(
        event,
        prepared.session.status,
      );
      types.push(mapped.type);
      if (mapped.type === "run.started")
        expect(mapped.conversationId).toBe(conversationId);
    }
    expect(types).toEqual([
      "run.started",
      "message.delta",
      "usage",
      "run.completed",
    ]);
    expect(app.calls).toHaveBeenCalledWith([
      { role: "user", content: "earlier" },
      { role: "assistant", content: "earlier answer" },
      { role: "user", content: "new question" },
    ]);
    expect(app.finish).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "COMPLETED",
        content: "fixture text",
        usage: { inputTokens: 3 },
      }),
    );
    expect(app.engine.activeCount).toBe(0);
  });

  it("never invokes the provider after an acceptance transaction failure", async () => {
    const app = harness({ acceptError: new PersistenceError("UNAVAILABLE") });
    await expect(
      app.service.begin(
        { modelId: "fixture", text: "question" },
        ownerId,
        "fixture_key_1234",
      ),
    ).rejects.toMatchObject({ code: "STORAGE_UNAVAILABLE" });
    expect(app.calls).not.toHaveBeenCalled();
    expect(app.engine.activeCount).toBe(0);
  });

  it("rejects duplicate keys and client-supplied histories before provider invocation", async () => {
    const duplicate = harness({ existingHash: "a".repeat(64) });
    await expect(
      duplicate.service.begin(
        { modelId: "fixture", text: "question" },
        ownerId,
        "fixture_key_1234",
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    const invalid = harness();
    await expect(
      invalid.service.begin(
        {
          modelId: "fixture",
          text: "question",
          messages: [{ role: "user", content: "forged" }],
        },
        ownerId,
        "fixture_key_1234",
      ),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    expect(duplicate.calls).not.toHaveBeenCalled();
    expect(invalid.calls).not.toHaveBeenCalled();
  });

  it("rejects oversized reconstructed context instead of silently truncating it", async () => {
    const app = harness({
      history: [{ role: "user", content: "x".repeat(8_001) }],
    });
    await expect(
      app.service.begin(
        { modelId: "fixture", text: "question", conversationId },
        ownerId,
        "fixture_key_1234",
      ),
    ).rejects.toMatchObject({ code: "CONTEXT_LIMIT_EXCEEDED" });
    expect(app.calls).not.toHaveBeenCalled();
  });
});
