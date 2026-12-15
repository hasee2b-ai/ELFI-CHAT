import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { PersistenceError } from "../application/contracts.js";
import { PrincipalLease } from "./principal-lease.js";
import pg from "pg";
import { PrismaConversationRepository } from "./prisma-conversation-repository.js";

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

afterEach(async () => {
  await Promise.all(
    repositories.splice(0).map((repository) => repository.close()),
  );
});

describe.skipIf(!databaseUrl)(
  "isolated PostgreSQL conversation repository",
  () => {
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
