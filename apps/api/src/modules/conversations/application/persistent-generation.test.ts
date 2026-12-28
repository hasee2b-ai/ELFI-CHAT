import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { GenerationEngine } from "../../generation/application/generation-engine.js";
import { assistantBehavior } from "../../generation/application/assistant-behavior.js";
import { parseGenerationLimits } from "../../generation/application/validation.js";
import { LocalAdmission } from "../../generation/infrastructure/local-admission.js";
import {
  createSenseNovaCatalog,
  flash,
  flashLite,
} from "../../generation/infrastructure/sensenova-catalog.js";
import {
  PersistentGeneration,
  RunPersistence,
} from "./persistent-generation.js";
import { PersistenceError } from "./contracts.js";
import type { ConversationRepository } from "./contracts.js";
import type {
  AIProvider,
  GenerationMessage,
  ModelCatalog,
} from "../../generation/application/contracts.js";
import type { PromptImage } from "./image-policy.js";
import { historicalImageNotice } from "./context-window.js";

const ownerId = "11111111-1111-4111-8111-111111111111";
const conversationId = "22222222-2222-4222-8222-222222222222";
const messageId = "33333333-3333-4333-8333-333333333333";
const image: PromptImage = {
  mediaType: "image/png",
  bytes: Uint8Array.of(1, 2, 3),
};

function harness(
  options: {
    history?: GenerationMessage[];
    acceptError?: Error;
    existingHash?: string;
    reasoning?: boolean;
    catalog?: ModelCatalog;
    regenerationImages?: PromptImage[];
  } = {},
) {
  const calls = vi.fn();
  const efforts = vi.fn();
  const provider: AIProvider = {
    id: "fixture",
    async *stream(input) {
      calls(input.messages);
      efforts(input.reasoningEffort);
      yield { type: "text_delta", text: "fixture text" };
      yield { type: "usage", inputTokens: 3 };
    },
  };
  const limits = parseGenerationLimits({ maxConcurrent: 1 });
  const admission = new LocalAdmission(limits);
  const reserve = vi.spyOn(admission, "reserve");
  const engine = new GenerationEngine(
    provider,
    options.catalog ?? {
      get: () => ({
        streaming: true,
        inputModalities: ["text"],
        thinking: options.reasoning
          ? { kind: "effort", values: ["none", "high"], default: "high" }
          : { kind: "unverified" },
      }),
    },
    admission,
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
    async regenerationTarget() {
      return options.catalog
        ? {
            userMessageId: messageId,
            content: "original",
            userSequence: 2,
            hasImages: Boolean(options.regenerationImages?.length),
          }
        : null;
    },
    async regenerationImages() {
      return options.regenerationImages ?? [];
    },
    async resolveImages() {
      return [image];
    },
    async forkContext() {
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
    repository,
    service: new PersistentGeneration(
      repository,
      engine,
      limits,
      Boolean(options.catalog),
    ),
    engine,
    calls,
    efforts,
    accept,
    reserve,
    finish,
  };
}

describe("persistent generation coordinator", () => {
  it.each([
    {
      label: "new attachment",
      body: { text: "question", attachmentIds: [messageId] },
    },
    {
      label: "edit with retained attachment",
      body: {
        conversationId,
        editUserMessageId: messageId,
        text: "edit",
        attachmentIds: [messageId],
      },
    },
  ])(
    "rejects Flash images before reservation or provider dispatch for $label",
    async ({ body }) => {
      const { catalog, publicModels } = createSenseNovaCatalog(
        flashLite,
        "international",
        true,
        true,
      );
      expect(
        publicModels.find((model) => model.id === flash)?.imageInput,
      ).toBeUndefined();
      expect(
        publicModels.find((model) => model.id === flashLite)?.imageInput,
      ).toBe(true);
      const app = harness({ catalog });
      const key = "fixture_image_key";
      await expect(
        app.service.begin({ ...body, modelId: flash }, ownerId, key),
      ).rejects.toMatchObject({ code: "IMAGE_INPUT_UNAVAILABLE", status: 422 });
      expect(app.reserve).not.toHaveBeenCalled();
      expect(app.accept).not.toHaveBeenCalled();
      expect(app.calls).not.toHaveBeenCalled();

      const allowed = await app.service.begin(
        { ...body, modelId: flashLite },
        ownerId,
        key,
      );
      for await (const event of allowed.session.events())
        await allowed.persistence.observe(event, allowed.session.status);
      expect(app.accept).toHaveBeenCalledOnce();
      expect(app.calls).toHaveBeenCalledExactlyOnceWith(
        expect.arrayContaining([expect.objectContaining({ images: [image] })]),
      );
    },
  );
  it("regenerates a saved image prompt as text without reading its bytes or storing a provider notice", async () => {
    const { catalog } = createSenseNovaCatalog(
      flashLite,
      "international",
      true,
      true,
    );
    const app = harness({ catalog, regenerationImages: [image] });
    const imageRead = vi.spyOn(app.repository, "regenerationImages");
    const run = await app.service.begin(
      {
        modelId: flash,
        conversationId,
        regenerateAssistantId: messageId,
      },
      ownerId,
      "regenerated_image_fixture",
    );
    for await (const event of run.session.events())
      await run.persistence.observe(event, run.session.status);
    expect(imageRead).not.toHaveBeenCalled();
    expect(app.calls).toHaveBeenCalledExactlyOnceWith([
      assistantBehavior,
      { role: "user", content: "original" + historicalImageNotice },
    ]);
    expect(app.accept).toHaveBeenCalledWith(
      expect.objectContaining({ text: "original" }),
    );
  });
  it("leaves first-text latency unset when a run ends after progress alone", async () => {
    const app = harness();
    const limits = parseGenerationLimits();
    const abort = new AbortController();
    const provider: AIProvider = {
      id: "progress-fixture",
      async *stream() {
        yield { type: "progress" };
        yield { type: "progress" };
        abort.abort();
      },
    };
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
    const current = engine.begin(
      { modelId: "fixture", messages: [{ role: "user", content: "fixture" }] },
      {
        principalId: ownerId,
        idempotencyKey: "progress-only",
        signal: abort.signal,
      },
    );
    const repository = app.repository;
    const store = new RunPersistence(repository, current.runId, {
      conversationId,
      userMessageId: randomUUID(),
      assistantMessageId: randomUUID(),
    });
    for await (const event of current.events())
      await store.observe(event, current.status);
    expect(app.finish).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        status: "CANCELLED",
        content: "",
        firstTextLatencyMs: undefined,
      }),
    );
  });
  it("defaults to High and normalizes omitted and explicit High to the same durable intent", async () => {
    const app = harness({ reasoning: true });
    const body = { modelId: "fixture", text: "question" };
    const prepared = await app.service.begin(body, ownerId, "fixture_key_1234");
    const expected = createHash("sha256")
      .update(JSON.stringify([null, "fixture", "question", "high"]))
      .digest("hex");
    expect(app.accept).toHaveBeenCalledWith(
      expect.objectContaining({
        reasoningEffort: "high",
        requestHash: expected,
      }),
    );
    for await (const event of prepared.session.events())
      await prepared.persistence.observe(event, prepared.session.status);
    expect(app.efforts).toHaveBeenCalledExactlyOnceWith("high");
    const replay = harness({ reasoning: true, existingHash: expected });
    await expect(
      replay.service.begin(
        { ...body, reasoningEffort: "high" },
        ownerId,
        "fixture_key_1234",
      ),
    ).rejects.toMatchObject({ code: "DUPLICATE_REQUEST" });
    await expect(
      replay.service.begin(
        { ...body, reasoningEffort: "none" },
        ownerId,
        "fixture_key_1234",
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    const legacyHash = createHash("sha256")
      .update(JSON.stringify([null, "fixture", "question"]))
      .digest("hex");
    const legacy = harness({ reasoning: true, existingHash: legacyHash });
    await expect(
      legacy.service.begin(body, ownerId, "fixture_key_1234"),
    ).rejects.toMatchObject({ code: "DUPLICATE_REQUEST" });
    await expect(
      legacy.service.begin(
        { ...body, reasoningEffort: "high" },
        ownerId,
        "fixture_key_1234",
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect(replay.efforts).not.toHaveBeenCalled();
    expect(legacy.efforts).not.toHaveBeenCalled();
  });

  it("rejects reuse of a saved idempotency key with a different allowed model", async () => {
    const existingHash = createHash("sha256")
      .update(
        JSON.stringify([null, "sensenova-6.8-flash-lite", "question", "high"]),
      )
      .digest("hex");
    const app = harness({ reasoning: true, existingHash });
    await expect(
      app.service.begin(
        {
          modelId: "sensenova-6.9-flash",
          text: "question",
          reasoningEffort: "high",
        },
        ownerId,
        "fixture_model_key",
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect(app.accept).not.toHaveBeenCalled();
    expect(app.calls).not.toHaveBeenCalled();
  });

  it.each([
    [true, "max", "UNSUPPORTED_CAPABILITY"],
    [false, "high", "UNSUPPORTED_CAPABILITY"],
    [true, "invented", "INVALID_REQUEST"],
    [true, 4, "INVALID_REQUEST"],
    [true, null, "INVALID_REQUEST"],
  ] as const)(
    "rejects invalid or unsupported effort before acceptance (%s, %s)",
    async (reasoning, reasoningEffort, code) => {
      const app = harness({ reasoning });
      await expect(
        app.service.begin(
          { modelId: "fixture", text: "question", reasoningEffort },
          ownerId,
          "fixture_key_1234",
        ),
      ).rejects.toMatchObject({ code });
      expect(app.accept).not.toHaveBeenCalled();
      expect(app.calls).not.toHaveBeenCalled();
    },
  );
  it("uses trusted stored context and persists one terminal outcome with actual usage", async () => {
    const app = harness({
      history: [
        { role: "user", content: "earlier" },
        { role: "assistant", content: "你好，欢迎回来。" },
      ],
    });
    const prepared = await app.service.begin(
      {
        modelId: "fixture",
        text: "Translate hello into Chinese.",
        conversationId,
      },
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
      assistantBehavior,
      { role: "user", content: "earlier" },
      { role: "assistant", content: "你好，欢迎回来。" },
      { role: "user", content: "Translate hello into Chinese." },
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
    app.accept.mockResolvedValueOnce({
      conversationId,
      userMessageId: randomUUID(),
      assistantMessageId: randomUUID(),
    });
    const retry = await app.service.begin(
      { modelId: "fixture", text: "question" },
      ownerId,
      "fixture_key_1234",
    );
    for await (const event of retry.session.events())
      await retry.persistence.observe(event, retry.session.status);
    expect(app.calls).toHaveBeenCalledOnce();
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
