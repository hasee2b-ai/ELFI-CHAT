import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PersistenceError } from "../application/contracts.js";
import { PrincipalLease } from "./principal-lease.js";
import pg from "pg";
import { PrismaConversationRepository } from "./prisma-conversation-repository.js";
import { PrismaImageStore } from "./prisma-image-store.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/index.js";
import { PersistentGeneration } from "../application/persistent-generation.js";
import { GenerationEngine } from "../../generation/application/generation-engine.js";
import { localGenerationLimits } from "../../generation/application/local-resource-policy.js";
import { LocalAdmission } from "../../generation/infrastructure/local-admission.js";
import { SenseNovaAdapter } from "../../generation/infrastructure/sensenova-adapter.js";
import {
  createSenseNovaCatalog,
  flash,
  flashLite,
} from "../../generation/infrastructure/sensenova-catalog.js";
import { assistantBehavior } from "../../generation/application/assistant-behavior.js";
import { historicalImageNotice } from "../application/context-window.js";

const databaseUrl = process.env.TEST_DATABASE_URL ?? "";
const repositories: PrismaConversationRepository[] = [];

async function fixture() {
  const repository = new PrismaConversationRepository(databaseUrl);
  repositories.push(repository);
  const ownerId = randomUUID();
  await repository.ensureLocalPrincipal(ownerId);
  return { repository, ownerId };
}

function submission(
  ownerId: string,
  overrides: { conversationId?: string; key?: string; modelId?: string } = {},
) {
  return {
    ownerId,
    text: "A focused fixture question",
    modelId: overrides.modelId ?? "fixture-model",
    key: overrides.key ?? randomUUID(),
    requestHash: "a".repeat(64),
    runId: randomUUID(),
    ...(overrides.conversationId
      ? { conversationId: overrides.conversationId }
      : {}),
  };
}

function providerFixture(repository: PrismaConversationRepository) {
  const fetcher = vi.fn<typeof fetch>(
    async () =>
      new Response(
        'data: {"choices":[{"delta":{"content":"Fixture continuation"}}]}\n\ndata: [DONE]\n\n',
        { headers: { "content-type": "text/event-stream" } },
      ),
  );
  const { catalog } = createSenseNovaCatalog(
    flashLite,
    "international",
    true,
    true,
  );
  const provider = new SenseNovaAdapter(
    "fixture",
    [flashLite, flash],
    "international",
    fetcher,
    {
      [flashLite]: { standard: 2000, highMax: 2000 },
      [flash]: { standard: 4096, highMax: 8192 },
    },
  );
  const engine = new GenerationEngine(
    provider,
    catalog,
    new LocalAdmission(localGenerationLimits),
    localGenerationLimits,
  );
  const service = new PersistentGeneration(
    repository,
    engine,
    localGenerationLimits,
    true,
  );
  return {
    service,
    fetcher,
    async run(ownerId: string, request: Record<string, unknown>) {
      const { session, persistence } = await service.begin(
        request,
        ownerId,
        randomUUID(),
      );
      let accepted;
      for await (const event of session.events()) {
        const observed = await persistence.observe(event, session.status);
        if (observed.type === "run.started") accepted = observed;
      }
      return {
        payload: JSON.parse(String(fetcher.mock.lastCall?.[1]?.body)),
        accepted,
      };
    },
  };
}

afterEach(async () => {
  await Promise.all(
    repositories.splice(0).map((repository) => repository.close()),
  );
});

describe.skipIf(!databaseUrl)(
  "isolated PostgreSQL conversation repository",
  () => {
    it("sends the last fifteen canonical pairs for follow-ups, regeneration and independent edits", async () => {
      const { repository, ownerId } = await fixture();
      const other = await fixture();
      const questions = Array.from(
        { length: 18 },
        (_, i) => `Fixture turn ${i}`,
      );
      questions[5] = "My name is Avery.";
      questions[6] = "Use numbered lists in this conversation.";
      questions[7] =
        "Write a TypeScript function that sorts the fixture results.";
      questions[8] = "Why does that comparator work?";
      const answers = questions.map((_, i) => `Fixture answer ${i}`);
      answers[7] = "Use results.sort((a, b) => a.score - b.score).";
      const messageIds = [];
      let conversationId: string | undefined;
      for (const [index, text] of questions.entries()) {
        const input = {
          ...submission(ownerId, { conversationId, modelId: flashLite }),
          text,
        };
        const run = await repository.accept(input);
        conversationId = run.conversationId;
        messageIds.push(run.userMessageId);
        await repository.finish({
          runId: input.runId,
          status: "COMPLETED",
          content: answers[index] ?? "",
          totalDurationMs: 1,
        });
        if (index === 8) {
          const attempt = {
            ...submission(ownerId, { conversationId }),
            regenerateAssistantId: run.assistantMessageId,
          };
          await repository.accept(attempt);
          await repository.finish({
            runId: attempt.runId,
            status: "CANCELLED",
            content: "Exclude this partial answer",
            totalDurationMs: 1,
          });
        }
      }
      const app = providerFixture(repository);
      const text =
        "Use my name and format preference to explain the comparator again.";
      const request = {
        conversationId,
        modelId: flash,
        text,
        reasoningEffort: "high",
      };
      await expect(
        app.service.begin(request, other.ownerId, randomUUID()),
      ).rejects.toMatchObject({ code: "CONVERSATION_NOT_FOUND" });
      expect(app.fetcher).not.toHaveBeenCalled();
      const first = await app.run(ownerId, request);
      const expected = (start: number, end: number, content: string) => [
        assistantBehavior,
        ...questions.slice(start, end).flatMap((question, index) => [
          { role: "user", content: question },
          { role: "assistant", content: answers[start + index] },
        ]),
        { role: "user", content },
      ];
      expect(first.payload).toMatchObject({
        model: flash,
        max_tokens: 8192,
        messages: expected(3, 18, text),
      });
      const retry = await app.run(ownerId, {
        conversationId,
        modelId: flashLite,
        regenerateAssistantId: first.accepted?.assistantMessageId,
        reasoningEffort: "medium",
      });
      expect(retry.payload).toMatchObject({
        model: flashLite,
        max_tokens: 2000,
        messages: expected(3, 18, text),
      });
      const edited = await app.run(ownerId, {
        conversationId,
        modelId: flash,
        editUserMessageId: messageIds[17],
        text: "Edited fork prompt",
        reasoningEffort: "low",
      });
      expect(edited.payload).toMatchObject({
        model: flash,
        max_tokens: 4096,
        messages: expected(2, 17, "Edited fork prompt"),
      });
      if (!conversationId || !edited.accepted?.conversationId)
        throw new Error("Missing conversation fixture");
      const forked = await repository.get(
        ownerId,
        edited.accepted.conversationId,
        50,
      );
      expect(forked?.messages).toHaveLength(36);
      expect(forked?.messages[0]?.content).toBe(questions[0]);
      expect(
        (await repository.get(ownerId, conversationId, 50))?.messages,
      ).toHaveLength(40);
    });

    it("projects mixed-model fork history as text and restores its original image when switching back", async () => {
      const { repository, ownerId } = await fixture();
      const other = await fixture();
      const client = new PrismaClient({
        adapter: new PrismaPg({ connectionString: databaseUrl }),
      });
      try {
        const image = await new PrismaImageStore(client).stage(ownerId, {
          filename: "context.png",
          mediaType: "image/png",
          bytes: Uint8Array.of(1, 2, 3),
          size: 3,
          width: 1,
          height: 1,
        });
        if (!image) throw new Error("Missing fixture image");
        const app = providerFixture(repository);
        await expect(
          app.service.begin(
            {
              text: "Incompatible new image",
              modelId: flash,
              attachmentIds: [image.id],
            },
            ownerId,
            randomUUID(),
          ),
        ).rejects.toMatchObject({ code: "IMAGE_INPUT_UNAVAILABLE" });
        expect(app.fetcher).not.toHaveBeenCalled();
        const first = { ...submission(ownerId), attachmentIds: [image.id] };
        const source = await repository.accept(first);
        await repository.finish({
          runId: first.runId,
          status: "COMPLETED",
          content: "The fixture image has a blue circle.",
          totalDurationMs: 1,
        });
        const second = submission(ownerId, {
          conversationId: source.conversationId,
        });
        const editTarget = await repository.accept(second);
        await repository.finish({
          runId: second.runId,
          status: "COMPLETED",
          content: "Excluded branch answer",
          totalDurationMs: 1,
        });
        const edit = {
          conversationId: source.conversationId,
          editUserMessageId: editTarget.userMessageId,
          text: "Follow up on the earlier image",
          reasoningEffort: "none",
        };
        await expect(
          app.service.begin(
            { ...edit, modelId: flash },
            other.ownerId,
            randomUUID(),
          ),
        ).rejects.toMatchObject({ code: "CONVERSATION_NOT_FOUND" });
        expect(app.fetcher).not.toHaveBeenCalled();
        const fork = await app.run(ownerId, { ...edit, modelId: flash });
        const textHistory = [
          assistantBehavior,
          { role: "user", content: first.text + historicalImageNotice },
          {
            role: "assistant",
            content: "The fixture image has a blue circle.",
          },
          { role: "user", content: edit.text },
        ];
        expect(fork.payload.messages).toEqual(textHistory);
        expect(fork.payload.messages[1].content).toContain(
          "Use prior descriptions when sufficient. Acknowledge unknown visual details without guessing. If inspection is needed, suggest switching to Flash Lite in this chat only if the original is still in its eligible context. Do not suggest uploading to the selected model.",
        );
        if (!fork.accepted?.conversationId) throw new Error("Missing fork");
        const forkId = fork.accepted.conversationId;
        await expect(
          app.service.begin(
            { ...edit, conversationId: forkId, modelId: flash },
            ownerId,
            randomUUID(),
          ),
        ).rejects.toMatchObject({ code: "CONVERSATION_NOT_FOUND" });
        expect(app.fetcher).toHaveBeenCalledOnce();
        const retry = await app.run(ownerId, {
          conversationId: forkId,
          modelId: flash,
          regenerateAssistantId: fork.accepted.assistantMessageId,
        });
        expect(retry.payload.messages).toEqual(textHistory);
        const followUp = "Check the blue circle against the image.";
        const restored = await app.run(ownerId, {
          conversationId: forkId,
          modelId: flashLite,
          text: followUp,
        });
        expect(restored.payload.messages).toEqual([
          assistantBehavior,
          {
            role: "user",
            content: [
              { type: "text", text: first.text },
              {
                type: "image_url",
                image_url: { url: "data:image/png;base64,AQID" },
              },
            ],
          },
          {
            role: "assistant",
            content: "The fixture image has a blue circle.",
          },
          { role: "user", content: edit.text },
          { role: "assistant", content: "Fixture continuation" },
          { role: "user", content: followUp },
        ]);
        const stored = await repository.get(ownerId, forkId, 50);
        expect(stored?.messages[0]).toMatchObject({
          content: first.text,
          images: [{ id: image.id, filename: "context.png" }],
        });
        expect(
          (await repository.get(ownerId, source.conversationId, 50))?.messages,
        ).toHaveLength(4);
      } finally {
        await client.$disconnect();
      }
    });

    it("regenerates a saved image prompt as text for Flash and reuses its bytes for Flash Lite", async () => {
      const { repository, ownerId } = await fixture();
      const client = new PrismaClient({
        adapter: new PrismaPg({ connectionString: databaseUrl }),
      });
      try {
        const image = await new PrismaImageStore(client).stage(ownerId, {
          filename: "retry.png",
          mediaType: "image/png",
          bytes: Uint8Array.of(4, 5, 6),
          size: 3,
          width: 1,
          height: 1,
        });
        if (!image) throw new Error("Missing retry image");
        const input = {
          ...submission(ownerId, { modelId: flashLite }),
          attachmentIds: [image.id],
        };
        const source = await repository.accept(input);
        await repository.finish({
          runId: input.runId,
          status: "COMPLETED",
          content: "Initial image answer",
          totalDurationMs: 1,
        });
        const app = providerFixture(repository);
        const retry = {
          conversationId: source.conversationId,
          regenerateAssistantId: source.assistantMessageId,
        };
        const first = await app.run(ownerId, { ...retry, modelId: flash });
        expect(first.payload.messages).toEqual([
          assistantBehavior,
          { role: "user", content: input.text + historicalImageNotice },
        ]);
        const second = await app.run(ownerId, {
          ...retry,
          modelId: flashLite,
          regenerateAssistantId: first.accepted?.assistantMessageId,
        });
        expect(second.payload.messages).toEqual([
          assistantBehavior,
          {
            role: "user",
            content: [
              { type: "text", text: input.text },
              {
                type: "image_url",
                image_url: { url: "data:image/png;base64,BAUG" },
              },
            ],
          },
        ]);
        const restored = await repository.get(
          ownerId,
          source.conversationId,
          50,
        );
        expect(
          restored?.messages.filter((message) => message.role === "user"),
        ).toMatchObject([{ content: input.text, images: [{ id: image.id }] }]);
      } finally {
        await client.$disconnect();
      }
    });

    it("keeps image links owner-scoped and preserves a fork reference after source deletion", async () => {
      const { repository, ownerId } = await fixture();
      const other = await fixture();
      const client = new PrismaClient({
        adapter: new PrismaPg({ connectionString: databaseUrl }),
      });
      const store = new PrismaImageStore(client);
      try {
        const staged = await store.stage(ownerId, {
          filename: "fixture.png",
          mediaType: "image/png",
          bytes: Uint8Array.of(1),
          size: 1,
          width: 1,
          height: 1,
        });
        if (!staged) throw new Error("Fixture could not stage");
        expect(await store.read(other.ownerId, staged.id)).toBeNull();
        expect(await store.discard(other.ownerId, staged.id)).toEqual({
          count: 0,
        });
        await expect(
          other.repository.accept({
            ...submission(other.ownerId),
            attachmentIds: [staged.id],
          }),
        ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        const input = { ...submission(ownerId), attachmentIds: [staged.id] };
        const source = await repository.accept(input);
        await repository.finish({
          runId: input.runId,
          status: "COMPLETED",
          content: "Answer",
          totalDurationMs: 1,
        });
        expect(await store.discard(ownerId, staged.id)).toEqual({ count: 0 });
        const retry = {
          ...submission(ownerId, { conversationId: source.conversationId }),
          regenerateAssistantId: source.assistantMessageId,
        };
        const retried = await repository.accept(retry);
        expect(retried.userMessageId).toBe(source.userMessageId);
        expect(
          await repository.regenerationImages(ownerId, retried.userMessageId),
        ).toEqual([
          expect.objectContaining({ id: staged.id, mediaType: "image/png" }),
        ]);
        await repository.finish({
          runId: retry.runId,
          status: "TIMED_OUT",
          safeErrorCode: "PROVIDER_TIMEOUT",
          content: "",
          totalDurationMs: 30_000,
        });
        expect(
          (
            await repository.get(ownerId, source.conversationId, 10)
          )?.messages.at(-1),
        ).toMatchObject({ status: "failed", errorCode: "PROVIDER_TIMEOUT" });
        const edit = {
          ...submission(ownerId),
          attachmentIds: [staged.id],
          fork: {
            conversationId: source.conversationId,
            messageId: source.userMessageId,
            maxMessages: 8,
          },
        };
        const fork = await repository.accept(edit);
        await repository.finish({
          runId: edit.runId,
          status: "COMPLETED",
          content: "Edited answer",
          totalDurationMs: 1,
        });
        expect(
          await repository.deleteConversation(ownerId, source.conversationId),
        ).toBe("deleted");
        expect(await store.read(ownerId, staged.id)).not.toBeNull();
        expect(
          (await repository.get(ownerId, fork.conversationId, 10))?.messages[0]
            ?.images,
        ).toEqual([staged]);
        expect(
          await repository.deleteConversation(ownerId, fork.conversationId),
        ).toBe("deleted");
        expect(await store.read(ownerId, staged.id)).toBeNull();
        expect(
          await repository.findIdempotency(ownerId, input.key),
        ).not.toBeNull();
        const abandoned = await store.stage(ownerId, {
          filename: "expired.png",
          mediaType: "image/png",
          bytes: Uint8Array.of(1),
          size: 1,
          width: 1,
          height: 1,
        });
        if (!abandoned) throw new Error("Fixture could not stage");
        await client.imageAttachment.update({
          where: { id: abandoned.id },
          data: { expiresAt: new Date(0) },
        });
        await store.cleanup();
        expect(
          await client.imageAttachment.findUnique({
            where: { id: abandoned.id },
          }),
        ).toBeNull();
      } finally {
        await client.$disconnect();
      }
    });

    it("serializes a fork with source deletion without leaving an orphaned conversation", async () => {
      const { repository, ownerId } = await fixture();
      const input = submission(ownerId);
      const source = await repository.accept(input);
      await repository.finish({
        runId: input.runId,
        status: "COMPLETED",
        content: "Answer",
        totalDurationMs: 1,
      });
      const edit = {
        ...submission(ownerId),
        text: "New fork",
        fork: {
          conversationId: source.conversationId,
          messageId: source.userMessageId,
          maxMessages: 8,
        },
      };
      const [deletion, accepted] = await Promise.allSettled([
        repository.deleteConversation(ownerId, source.conversationId),
        repository.accept(edit),
      ]);
      expect(deletion).toEqual({ status: "fulfilled", value: "deleted" });
      const history = await repository.list(ownerId, 10);
      if (accepted.status === "fulfilled") {
        expect(history.items.map(({ id }) => id)).toEqual([
          accepted.value.conversationId,
        ]);
        expect(
          (await repository.get(ownerId, accepted.value.conversationId, 10))
            ?.messages,
        ).toHaveLength(2);
      } else {
        expect(accepted.reason).toMatchObject({
          code: "CONVERSATION_NOT_FOUND",
        });
        expect(history.items).toHaveLength(0);
      }
    });
    it("finds Unicode title and message matches beyond history pagination without exposing other accounts", async () => {
      const { repository, ownerId } = await fixture();
      const { ownerId: other } = await fixture();
      const first = { ...submission(ownerId), text: "Old question about CAFÉ" };
      const source = await repository.accept(first);
      await repository.finish({
        runId: first.runId,
        status: "COMPLETED",
        content: "Another Café answer with <em>literal</em> and 10% off",
        totalDurationMs: 1,
      });
      const second = { ...submission(ownerId), text: "A second Café" };
      await repository.accept(second);
      await repository.finish({
        runId: second.runId,
        status: "COMPLETED",
        content: "Also CAFÉ",
        totalDurationMs: 1,
      });
      const db = new pg.Client({ connectionString: databaseUrl });
      await db.connect();
      try {
        await db.query(
          `INSERT INTO "Conversation" (id,"ownerId",title,"lastActivityAt") SELECT gen_random_uuid(), $1, 'Decoy ' || n, now()+interval '1 day' FROM generate_series(1,52) AS n`,
          [ownerId],
        );
      } finally {
        await db.end();
      }
      expect(
        (await repository.list(ownerId, 50)).items.some(
          ({ id }) => id === source.conversationId,
        ),
      ).toBe(false);
      const page = await repository.search(ownerId, "café", 1);
      expect(page.items).toHaveLength(1);
      expect(page.nextCursor).toBeDefined();
      const next = await repository.search(ownerId, "CAFÉ", 1, page.nextCursor);
      expect(next.items).toHaveLength(1);
      expect(next.items[0]?.id).not.toBe(page.items[0]?.id);
      expect(
        (await repository.search(ownerId, "old question", 20)).items[0]?.id,
      ).toBe(source.conversationId);
      expect(
        (await repository.search(ownerId, "<em>literal</em>", 20)).items[0]
          ?.snippet,
      ).toContain("<em>literal</em>");
      expect((await repository.search(ownerId, "10%", 20)).items).toHaveLength(
        1,
      );
      expect((await repository.search(other, "café", 20)).items).toEqual([]);
    });

    it("forks canonical earlier turns durably without copying runs and exports independent history", async () => {
      const { repository, ownerId } = await fixture();
      const { ownerId: other } = await fixture();
      const first = { ...submission(ownerId), text: "Earlier question" };
      const original = await repository.accept(first);
      await repository.finish({
        runId: first.runId,
        status: "COMPLETED",
        content: "Superseded",
        totalDurationMs: 1,
      });
      const retry = {
        ...submission(ownerId, {
          conversationId: original.conversationId,
          modelId: "sensenova-6.9-flash",
        }),
        regenerateAssistantId: original.assistantMessageId,
        reasoningEffort: "high" as const,
      };
      await repository.accept(retry);
      await repository.finish({
        runId: retry.runId,
        status: "COMPLETED",
        content: "Chosen answer",
        totalDurationMs: 1,
        usage: {
          totalTokens: 9,
          inputTokens: 5,
          outputTokens: 4,
          cachedTokens: 2,
          reasoningTokens: 3,
        },
      });
      const source = {
        ...submission(ownerId, { conversationId: original.conversationId }),
        text: "Edit this source question",
      };
      const target = await repository.accept(source);
      const fork = {
        conversationId: original.conversationId,
        messageId: target.userMessageId,
        maxMessages: 10,
      };
      await expect(repository.forkContext(ownerId, fork)).rejects.toMatchObject(
        { code: "CONCURRENCY_LIMIT" },
      );
      await repository.finish({
        runId: source.runId,
        status: "CANCELLED",
        content: "Partial response",
        totalDurationMs: 1,
      });
      await expect(repository.forkContext(other, fork)).rejects.toMatchObject({
        code: "CONVERSATION_NOT_FOUND",
      });
      expect(await repository.forkContext(ownerId, fork)).toEqual([
        { role: "user", content: "Earlier question" },
        { role: "assistant", content: "Chosen answer" },
      ]);
      const edit = {
        ...submission(ownerId, { modelId: "sensenova-6.8-flash-lite" }),
        text: "Replacement question",
        fork,
      };
      const created = await repository.accept(edit);
      await repository.finish({
        runId: edit.runId,
        status: "COMPLETED",
        content: "New answer",
        totalDurationMs: 1,
      });
      const restored = await repository.get(
        ownerId,
        created.conversationId,
        10,
      );
      expect(restored?.messages).toMatchObject([
        { content: "Earlier question" },
        {
          content: "Chosen answer",
          status: "completed",
          inherited: true,
          modelId: "sensenova-6.9-flash",
          reasoningEffort: "high",
        },
        { content: "Replacement question" },
        { content: "New answer", modelId: "sensenova-6.8-flash-lite" },
      ]);
      expect(restored?.messages[1]?.usage).toBeUndefined();
      expect(
        (await repository.get(ownerId, original.conversationId, 10))
          ?.messages[2]?.usage,
      ).toEqual({
        totalTokens: 9,
        inputTokens: 5,
        outputTokens: 4,
        cachedTokens: 2,
        reasoningTokens: 3,
      });
      expect(
        await repository.completedContext(ownerId, created.conversationId, 12),
      ).toHaveLength(4);
      const exported = await repository.exportConversation(
        ownerId,
        original.conversationId,
      );
      expect(exported).toMatchObject({
        messages: [
          { content: "Earlier question" },
          { content: "Superseded" },
          { content: "Chosen answer" },
          { content: "Edit this source question" },
          {
            content: "Partial response",
            outcome: "cancelled, partial response",
          },
        ],
      });
      expect(
        await repository.exportConversation(other, original.conversationId),
      ).toBeNull();
      const db = new pg.Client({ connectionString: databaseUrl });
      await db.connect();
      try {
        expect(
          (
            await db.query(
              'SELECT count(*)::int AS runs FROM "GenerationRun" WHERE "conversationId"=$1',
              [created.conversationId],
            )
          ).rows[0].runs,
        ).toBe(1);
        await db.query(
          `INSERT INTO "Message" (id,"conversationId",sequence,role,content)
          SELECT gen_random_uuid(), $1, 100+n,'USER', 'Oversized export fixture' FROM generate_series(1,2001) n`,
          [created.conversationId],
        );
        expect(
          await repository.exportConversation(ownerId, created.conversationId),
        ).toBe("oversized");
      } finally {
        await db.end();
      }
      expect(
        await repository.deleteConversation(ownerId, original.conversationId),
      ).toBe("deleted");
      expect(
        await repository.exportConversation(ownerId, original.conversationId),
      ).toBeNull();
      expect(
        (await repository.get(ownerId, created.conversationId, 10))
          ?.conversation.id,
      ).toBe(created.conversationId);
    });
    it("paginates pinned history without duplicates and persists rename through later generation", async () => {
      const { repository, ownerId } = await fixture();
      const { ownerId: other } = await fixture();
      const inputs = Array.from({ length: 4 }, () => submission(ownerId));
      const ids: string[] = [];
      for (const input of inputs) {
        const result = await repository.accept(input);
        ids.push(result.conversationId);
        await repository.finish({
          runId: input.runId,
          status: "COMPLETED",
          content: "Saved answer",
          totalDurationMs: 2,
        });
      }
      const [first, second] = ids;
      if (!first || !second)
        throw new Error("Expected seeded conversation IDs");
      await expect(
        repository.updateConversation(other, first, { pinned: true }),
      ).resolves.toBeNull();
      const pinned = await repository.updateConversation(ownerId, first, {
        pinned: true,
      });
      expect(pinned?.pinnedAt).toBeDefined();
      expect(
        await repository.updateConversation(ownerId, first, { pinned: true }),
      ).toEqual(pinned);
      await repository.updateConversation(ownerId, second, { pinned: true });
      const observed = [];
      let cursor: string | undefined;
      do {
        const page = await repository.list(ownerId, 1, cursor, true);
        observed.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor && observed.length <= ids.length);
      expect(new Set(observed.map((row) => row.id))).toEqual(new Set(ids));
      expect(observed).toHaveLength(4);
      expect(observed.map((row) => Boolean(row.pinnedAt))).toEqual([
        true,
        true,
        false,
        false,
      ]);
      const unpinned = await repository.updateConversation(ownerId, first, {
        pinned: false,
      });
      expect(unpinned?.pinnedAt).toBeUndefined();
      expect(
        await repository.updateConversation(ownerId, first, { pinned: false }),
      ).toEqual(unpinned);
      await expect(
        repository.updateConversation(other, second, { title: "Foreign" }),
      ).resolves.toBeNull();
      expect(
        await repository.updateConversation(ownerId, second, {
          title: "🦉 読書の時間",
        }),
      ).toMatchObject({ title: "🦉 読書の時間", pinnedAt: expect.any(String) });
      const next = submission(ownerId, { conversationId: second });
      await repository.accept(next);
      expect(await repository.get(ownerId, second, 10)).toMatchObject({
        conversation: { title: "🦉 読書の時間" },
        messages: [
          expect.anything(),
          expect.objectContaining({ content: "Saved answer" }),
          expect.anything(),
          expect.anything(),
        ],
      });
    });

    it("permanently deletes settled data while retaining usage and owner-scoped idempotency", async () => {
      const { repository, ownerId } = await fixture();
      const { ownerId: other } = await fixture();
      const input = submission(ownerId);
      const { conversationId } = await repository.accept(input);
      expect(await repository.deleteConversation(other, conversationId)).toBe(
        "missing",
      );
      expect(await repository.deleteConversation(ownerId, conversationId)).toBe(
        "active",
      );
      await repository.finish({
        runId: input.runId,
        status: "COMPLETED",
        content: "Private response",
        totalDurationMs: 2,
        usage: { totalTokens: 12 },
      });
      await repository.updateConversation(ownerId, conversationId, {
        pinned: true,
      });
      expect(await repository.deleteConversation(ownerId, conversationId)).toBe(
        "deleted",
      );
      expect(await repository.get(ownerId, conversationId, 10)).toBeNull();
      expect(await repository.deleteConversation(ownerId, conversationId)).toBe(
        "missing",
      );
      expect(await repository.findIdempotency(ownerId, input.key)).toEqual({
        requestHash: input.requestHash,
      });
      expect(await repository.findIdempotency(other, input.key)).toBeNull();
      await expect(
        repository.accept(submission(ownerId, { key: input.key })),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      const db = new pg.Client({ connectionString: databaseUrl });
      await db.connect();
      try {
        const { rows } = await db.query(
          'SELECT (SELECT count(*)::int FROM "Message" WHERE "conversationId"=$1) AS messages, (SELECT count(*)::int FROM "GenerationRun" WHERE "conversationId"=$1) AS runs, (SELECT "totalTokens" FROM "DeletedGenerationAdmission" WHERE "ownerId"=$2 AND "idempotencyKey"=$3) AS usage',
          [conversationId, ownerId, input.key],
        );
        expect(rows[0]).toEqual({ messages: 0, runs: 0, usage: 12 });
      } finally {
        await db.end();
      }
    });

    it("serializes permanent deletion with a competing admission", async () => {
      const { repository, ownerId } = await fixture();
      const input = submission(ownerId);
      const { conversationId } = await repository.accept(input);
      await repository.finish({
        runId: input.runId,
        status: "COMPLETED",
        content: "Answer",
        totalDurationMs: 2,
      });
      const [deletion, admission] = await Promise.allSettled([
        repository.deleteConversation(ownerId, conversationId),
        repository.accept(submission(ownerId, { conversationId })),
      ]);
      expect(deletion.status).toBe("fulfilled");
      if (deletion.status !== "fulfilled") return;
      if (deletion.value === "deleted") {
        expect(admission.status).toBe("rejected");
        expect(await repository.get(ownerId, conversationId, 10)).toBeNull();
      } else {
        expect(deletion.value).toBe("active");
        expect(admission.status).toBe("fulfilled");
        expect(
          (await repository.get(ownerId, conversationId, 10))?.messages,
        ).toHaveLength(4);
      }
    });
    it("appends only assistant attempts, rejects stale targets atomically, and uses the latest successful answer", async () => {
      const { repository, ownerId } = await fixture();
      const { ownerId: foreignOwner } = await fixture();
      const original = submission(ownerId);
      const accepted = await repository.accept(original);
      await repository.finish({
        runId: original.runId,
        status: "COMPLETED",
        content: "Original answer",
        totalDurationMs: 2,
      });
      const { conversationId, userMessageId, assistantMessageId } = accepted;
      await expect(
        repository.regenerationTarget(
          foreignOwner,
          conversationId,
          assistantMessageId,
        ),
      ).resolves.toBeNull();
      const target = await repository.regenerationTarget(
        ownerId,
        conversationId,
        assistantMessageId,
      );
      expect(target).toMatchObject({
        userMessageId,
        userSequence: 1,
        content: original.text,
      });
      expect(
        await repository.completedContext(
          ownerId,
          conversationId,
          12,
          target?.userSequence,
        ),
      ).toEqual([]);
      const attempts = [
        submission(ownerId, { conversationId }),
        submission(ownerId, { conversationId }),
      ];
      const results = await Promise.allSettled(
        attempts.map((input) =>
          repository.accept({
            ...input,
            regenerateAssistantId: assistantMessageId,
          }),
        ),
      );
      const winner = results.findIndex(
        (result) => result.status === "fulfilled",
      );
      expect(
        results.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      const attempt = attempts[winner];
      const result = results[winner];
      if (!attempt || result?.status !== "fulfilled")
        throw new Error("No accepted attempt");
      expect(result.value.userMessageId).toBe(userMessageId);
      await repository.finish({
        runId: attempt.runId,
        status: "FAILED",
        content: "Partial answer",
        totalDurationMs: 2,
      });
      await expect(
        repository.regenerationTarget(
          ownerId,
          conversationId,
          assistantMessageId,
        ),
      ).rejects.toMatchObject({
        code: "REGENERATION_TARGET_STALE",
      });
      expect(
        await repository.completedContext(ownerId, conversationId, 12),
      ).toEqual([
        { role: "user", content: original.text },
        { role: "assistant", content: "Original answer" },
      ]);
      const replacement = submission(ownerId, { conversationId });
      await repository.accept({
        ...replacement,
        regenerateAssistantId: result.value.assistantMessageId,
      });
      await repository.finish({
        runId: replacement.runId,
        status: "COMPLETED",
        content: "Replacement answer",
        totalDurationMs: 2,
      });
      const stored = await repository.get(ownerId, conversationId, 10);
      expect(
        stored?.messages.map(({ sequence, role, content }) => [
          sequence,
          role,
          content,
        ]),
      ).toEqual([
        [1, "user", original.text],
        [2, "assistant", "Original answer"],
        [3, "assistant", "Partial answer"],
        [4, "assistant", "Replacement answer"],
      ]);
      expect(
        await repository.completedContext(ownerId, conversationId, 12),
      ).toEqual([
        { role: "user", content: original.text },
        { role: "assistant", content: "Replacement answer" },
      ]);
    });
    it("adds nullable reasoning to a prior schema without backfilling historical runs", async () => {
      const client = new pg.Client({ connectionString: databaseUrl });
      await client.connect();
      try {
        await client.query("BEGIN");
        await client.query("CREATE SCHEMA reasoning_upgrade_fixture");
        await client.query(
          "SET LOCAL search_path TO reasoning_upgrade_fixture",
        );
        const migrations = new URL(
          "../../../../prisma/migrations/",
          import.meta.url,
        );
        await client.query(
          await readFile(
            new URL(
              "20261214072356_phase06_persistence/migration.sql",
              migrations,
            ),
            "utf8",
          ),
        );
        const [owner, conversation, user, assistant, run] = Array.from(
          { length: 5 },
          () => randomUUID(),
        );
        await client.query(
          'INSERT INTO "Principal" (id, kind) VALUES ($1, $2)',
          [owner, "LOCAL_DEVELOPMENT"],
        );
        await client.query(
          'INSERT INTO "Conversation" (id, "ownerId", title) VALUES ($1, $2, $3)',
          [conversation, owner, "Fixture conversation"],
        );
        await client.query(
          "INSERT INTO \"Message\" (id, \"conversationId\", sequence, role, content) VALUES ($1, $3, 1, 'USER', 'Fixture question'), ($2, $3, 2, 'ASSISTANT', 'Fixture answer')",
          [user, assistant, conversation],
        );
        await client.query(
          'INSERT INTO "GenerationRun" (id, "ownerId", "conversationId", "userMessageId", "assistantMessageId", "modelId", "idempotencyKey", "requestHash") VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
          [
            run,
            owner,
            conversation,
            user,
            assistant,
            "fixture-model",
            "fixture-key",
            "a".repeat(64),
          ],
        );
        await client.query(
          await readFile(
            new URL(
              "20261215000000_generation_reasoning_effort/migration.sql",
              migrations,
            ),
            "utf8",
          ),
        );
        const result = await client.query(
          'SELECT r."reasoningEffort", m.content FROM "GenerationRun" r JOIN "Message" m ON m.id = r."assistantMessageId" WHERE r.id = $1',
          [run],
        );
        expect(result.rows).toEqual([
          { reasoningEffort: null, content: "Fixture answer" },
        ]);
      } finally {
        await client.query("ROLLBACK");
        await client.end();
      }
    });

    it("creates owned ordered messages, persists nullable usage, and denies another owner", async () => {
      const { repository, ownerId } = await fixture();
      const other = randomUUID();
      await repository.ensureLocalPrincipal(other);
      const input = submission(ownerId);
      const accepted = await repository.accept(input);
      expect(
        await repository.get(other, accepted.conversationId, 20),
      ).toBeNull();
      expect(
        await repository.completedContext(other, accepted.conversationId, 32),
      ).toBeNull();
      await repository.markRunning(input.runId);
      expect(
        await repository.finish({
          runId: input.runId,
          status: "COMPLETED",
          content: "Fixture answer",
          totalDurationMs: 120,
          firstTextLatencyMs: 25,
          usage: { inputTokens: 7 },
        }),
      ).toBe(true);
      expect(
        await repository.finish({
          runId: input.runId,
          status: "CANCELLED",
          content: "changed",
          totalDurationMs: 130,
        }),
      ).toBe(false);
      const loaded = await repository.get(ownerId, accepted.conversationId, 20);
      expect(
        loaded?.messages.map((message) => [
          message.sequence,
          message.role,
          message.content,
        ]),
      ).toEqual([
        [1, "user", input.text],
        [2, "assistant", "Fixture answer"],
      ]);
      expect(loaded?.messages[1]).toMatchObject({
        status: "completed",
        usage: { inputTokens: 7 },
        firstTextLatencyMs: 25,
      });
      expect(loaded?.messages[1]?.usage?.outputTokens).toBeUndefined();
      expect(
        await repository.completedContext(ownerId, accepted.conversationId, 32),
      ).toEqual([
        { role: "user", content: input.text },
        { role: "assistant", content: "Fixture answer" },
      ]);
    });

    it("enforces one active run, durable idempotency, and deterministic sequence allocation", async () => {
      const { repository, ownerId } = await fixture();
      const first = submission(ownerId);
      const accepted = await repository.accept(first);
      expect(await repository.findIdempotency(ownerId, first.key)).toEqual({
        requestHash: first.requestHash,
      });
      const second = submission(ownerId, {
        conversationId: accepted.conversationId,
      });
      await expect(repository.accept(second)).rejects.toMatchObject({
        code: "CONFLICT",
      } satisfies Partial<PersistenceError>);
      await repository.finish({
        runId: first.runId,
        status: "CANCELLED",
        content: "partial",
        totalDurationMs: 3,
      });
      await repository.accept(second);
      await expect(
        repository.accept({
          ...submission(ownerId, { conversationId: accepted.conversationId }),
          key: first.key,
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
      } satisfies Partial<PersistenceError>);
      const page = await repository.get(ownerId, accepted.conversationId, 2);
      expect(page?.messages.map((message) => message.sequence)).toEqual([3, 4]);
      expect(page?.nextBefore).toBe(3);
      expect(
        (
          await repository.get(ownerId, accepted.conversationId, 2, 3)
        )?.messages.map((message) => message.sequence),
      ).toEqual([1, 2]);
    });

    it("enforces composite ownership foreign keys and nonnegative usage in PostgreSQL", async () => {
      const { repository, ownerId } = await fixture();
      const other = randomUUID();
      await repository.ensureLocalPrincipal(other);
      const input = submission(ownerId);
      const accepted = await repository.accept(input);
      const client = new pg.Client({ connectionString: databaseUrl });
      await client.connect();
      try {
        const unusedAssistant = randomUUID();
        await client.query(
          `INSERT INTO "Message" ("id", "conversationId", "sequence", "role", "content") VALUES ($1,$2,3,'ASSISTANT','')`,
          [unusedAssistant, accepted.conversationId],
        );
        await expect(
          client.query(
            `INSERT INTO "GenerationRun" ("id", "ownerId", "conversationId", "userMessageId", "assistantMessageId", "modelId", "status", "idempotencyKey", "requestHash", "finishedAt") VALUES ($1,$2,$3,$4,$5,$6,'COMPLETED',$7,$8,NOW())`,
            [
              randomUUID(),
              other,
              accepted.conversationId,
              accepted.userMessageId,
              unusedAssistant,
              "fixture-model",
              randomUUID(),
              "a".repeat(64),
            ],
          ),
        ).rejects.toMatchObject({ code: "23503" });
        await expect(
          client.query(
            `UPDATE "GenerationRun" SET "inputTokens" = -1 WHERE "id" = $1`,
            [input.runId],
          ),
        ).rejects.toMatchObject({ code: "23514" });
      } finally {
        await client.end();
      }
    });

    it("rolls back conversation and messages when a database constraint rejects the run", async () => {
      const { repository, ownerId } = await fixture();
      await expect(
        repository.accept(submission(ownerId, { modelId: "invalid model" })),
      ).rejects.toMatchObject({
        code: "UNAVAILABLE",
      } satisfies Partial<PersistenceError>);
      expect((await repository.list(ownerId, 20)).items).toEqual([]);
    });

    it("stores partial cancellation and recovers only nonterminal runs", async () => {
      const { repository, ownerId } = await fixture();
      const first = submission(ownerId);
      const accepted = await repository.accept(first);
      await repository.markRunning(first.runId);
      await repository.finish({
        runId: first.runId,
        status: "CANCELLED",
        content: "Partial fixture",
        totalDurationMs: 50,
      });
      const second = submission(ownerId, {
        conversationId: accepted.conversationId,
      });
      await repository.accept(second);
      expect(await repository.recoverInterrupted(ownerId, 100)).toBe(1);
      expect(await repository.recoverInterrupted(ownerId, 100)).toBe(0);
      const loaded = await repository.get(ownerId, accepted.conversationId, 20);
      expect(loaded?.messages[1]).toMatchObject({
        content: "Partial fixture",
        status: "interrupted",
      });
      expect(loaded?.messages[3]).toMatchObject({
        content: "",
        status: "interrupted",
        errorCode: "PROCESS_INTERRUPTED",
      });
    });

    it("paginates owned conversation summaries with stable keyset order", async () => {
      const { repository, ownerId } = await fixture();
      for (let index = 0; index < 3; index++) {
        const input = submission(ownerId);
        await repository.accept(input);
        await repository.finish({
          runId: input.runId,
          status: "CANCELLED",
          content: "",
          totalDurationMs: 1,
        });
      }
      const first = await repository.list(ownerId, 2);
      expect(first.items).toHaveLength(2);
      expect(first.nextCursor).toBeTruthy();
      const second = await repository.list(ownerId, 2, first.nextCursor);
      expect(second.items).toHaveLength(1);
      expect(
        new Set([...first.items, ...second.items].map((item) => item.id)).size,
      ).toBe(3);
    });

    it("holds an exclusive principal advisory lock on a dedicated connection", async () => {
      const owner = randomUUID();
      const first = new PrincipalLease(databaseUrl, owner, () => {});
      const second = new PrincipalLease(databaseUrl, owner, () => {});
      expect(await first.acquire()).toBe(true);
      expect(await second.acquire()).toBe(false);
      await second.close();
      await first.close();
      const third = new PrincipalLease(databaseUrl, owner, () => {});
      expect(await third.acquire()).toBe(true);
      await third.close();
    });

    it("fails closed when the dedicated advisory-lock connection is terminated", async () => {
      let lost = false;
      const lease = new PrincipalLease(databaseUrl, randomUUID(), () => {
        lost = true;
      });
      expect(await lease.acquire()).toBe(true);
      const pid = lease.processId;
      if (!pid) throw new Error("Missing test lock-session process ID");
      const admin = new pg.Client({ connectionString: databaseUrl });
      await admin.connect();
      try {
        await admin.query("SELECT pg_terminate_backend($1)", [pid]);
      } finally {
        await admin.end();
      }
      await expect.poll(() => lease.active).toBe(false);
      expect(lost).toBe(true);
      await lease.close();
    });
  },
);
