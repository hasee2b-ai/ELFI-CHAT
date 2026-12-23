import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, describe } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/index.js";
import { Authentication } from "../application/authentication.js";
import { tokenDigest } from "../application/policy.js";
import { PasswordHasher } from "./password-hasher.js";
import { PrismaAuthRepository } from "./prisma-auth-repository.js";
import { PrismaAuthThrottle } from "./prisma-auth-throttle.js";
import { AuthenticatedGeneration } from "./authenticated-generation.js";
import { GenerationError } from "../../generation/application/generation-error.js";
import type { AIProvider } from "../../generation/application/contracts.js";
import { createSenseNovaCatalog } from "../../generation/infrastructure/sensenova-catalog.js";
import { PrismaConversationRepository } from "../../conversations/infrastructure/prisma-conversation-repository.js";
import { rollingAdmissions } from "../../conversations/infrastructure/generation-admissions.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const email = "account-fixture@example.test";
const password = "durable fixture passphrase";

describe.skipIf(!databaseUrl)("PostgreSQL authentication and executor", () => {
  let client: PrismaClient;
  let repository: PrismaAuthRepository;
  let auth: Authentication;
  beforeAll(async () => {
    client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl }),
    });
    repository = new PrismaAuthRepository(client);
    const hasher = new PasswordHasher();
    auth = new Authentication(
      repository,
      hasher,
      await hasher.hash("dummy fixture passphrase"),
      () => undefined,
      new PrismaAuthThrottle(client),
    );
  });
  afterAll(async () => {
    await client?.$disconnect();
  });

  it("serializes attempts across independent clients and preserves the window across replacement", async () => {
    const rival = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl }),
    });
    try {
      const first = new PrismaAuthThrottle(client);
      const second = new PrismaAuthThrottle(rival);
      const identity = "parallel-throttle@example.test";
      await rival.$connect();
      const attempts = [];
      for (let pair = 0; pair < 7; pair++) {
        attempts.push(
          ...(await Promise.allSettled([
            first.take("login-identity", identity),
            second.take("login-identity", identity),
          ])),
        );
      }
      expect(
        attempts.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(10);
      for (const attempt of attempts) {
        if (attempt.status === "rejected")
          expect(attempt.reason).toMatchObject({
            status: 429,
            retryAfter: expect.any(Number),
          });
      }
      await expect(
        new PrismaAuthThrottle(rival).take("login-identity", identity),
      ).rejects.toMatchObject({ status: 429 });
      await expect(second.take("login-ip", identity)).resolves.toBeUndefined();
      const key = new Uint8Array(tokenDigest("login-identity:" + identity));
      await client.authThrottleBucket.update({
        where: { key },
        data: { expiresAt: new Date(0) },
      });
      await expect(
        second.take("login-identity", identity),
      ).resolves.toBeUndefined();
      await expect(
        client.authThrottleBucket.findUnique({ where: { key } }),
      ).resolves.toMatchObject({ attempts: 1 });
    } finally {
      await rival.$disconnect();
    }
  });

  it("fails closed under sustained shard lock contention without consuming an attempt", async () => {
    const identity = "held-throttle@example.test";
    const digest = tokenDigest("login-identity:" + identity);
    const shard = digest.readUInt8(0) % 128;
    let markAcquired!: () => void;
    let releaseLock!: () => void;
    const acquired = new Promise<void>((resolve) => {
      markAcquired = resolve;
    });
    const released = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const lock = client.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(1163282516::integer, ${shard}::integer)`;
        markAcquired();
        await released;
      },
      { timeout: 8_000 },
    );
    const throttle = new PrismaAuthThrottle(client);
    try {
      await Promise.race([acquired, lock]);
      await expect(
        throttle.take("login-identity", identity),
      ).rejects.toMatchObject({ status: 503 });
    } finally {
      releaseLock();
      await lock;
    }
    const where = { key: new Uint8Array(digest) };
    await expect(
      client.authThrottleBucket.findUnique({ where }),
    ).resolves.toBeNull();
    await throttle.take("login-identity", identity);
    await expect(
      client.authThrottleBucket.findUnique({ where }),
    ).resolves.toMatchObject({ attempts: 1 });
  });

  it("caps a shard, expires only obsolete records, and limits maintenance batches", async () => {
    const throttle = new PrismaAuthThrottle(client);
    const scope = "register";
    const identity = "capacity-fixture";
    const key = tokenDigest(scope + ":" + identity);
    const shard = key.readUInt8(0) % 128;
    const expiry = new Date(Date.now() + 60_000);
    const keys = Array.from(
      { length: 32 },
      (_, index) => new Uint8Array(tokenDigest("capacity-row:" + index)),
    );
    await client.authThrottleBucket.createMany({
      data: keys.map((key) => ({ key, shard, attempts: 1, expiresAt: expiry })),
    });
    const expired = Array.from(
      { length: 205 },
      (_, index) => new Uint8Array(tokenDigest("expired-row:" + index)),
    );
    try {
      await expect(throttle.take(scope, identity)).rejects.toMatchObject({
        status: 503,
      });
      await client.authThrottleBucket.createMany({
        data: expired.map((key) => ({
          key,
          shard: (shard + 1) % 128,
          attempts: 1,
          expiresAt: new Date(0),
        })),
      });
      await expect(throttle.cleanup()).resolves.toBe(200);
      await expect(
        client.authThrottleBucket.count({ where: { key: { in: keys } } }),
      ).resolves.toBe(32);
      await client.authThrottleBucket.updateMany({
        where: { key: { equals: keys[0] } },
        data: { expiresAt: new Date(0) },
      });
      await expect(throttle.take(scope, identity)).resolves.toBeUndefined();
    } finally {
      await client.authThrottleBucket.deleteMany({
        where: { key: { in: [...keys, ...expired, new Uint8Array(key)] } },
      });
    }
  });

  it("isolates development principals and registers concurrent duplicates atomically", async () => {
    const distinct = await client.principal.count({
      where: { kind: "AUTHENTICATED_USER" },
    });
    await Promise.all(
      [1, 2].map(() => auth.register({ email, password }, "127.0.0.1")),
    );
    const account = await client.userAccount.findUniqueOrThrow({
      where: { emailNormalized: email },
    });
    expect(account.generationEnabled).toBe(false);
    expect(
      await client.principal.count({ where: { kind: "AUTHENTICATED_USER" } }),
    ).toBe(distinct + 1);
    const id = randomUUID();
    await client.principal.create({ data: { id, kind: "LOCAL_DEVELOPMENT" } });
    await expect(
      client.userAccount.create({
        data: {
          id: randomUUID(),
          principalId: id,
          emailNormalized: "forbidden@example.test",
          passwordHash: "fixture",
        },
      }),
    ).rejects.toThrow();
  });

  it("stores digests, rotates on login, and rejects revoked or expired sessions", async () => {
    const first = await auth.login({ email, password }, "127.0.0.1");
    const row = await client.authSession.findUniqueOrThrow({
      where: { id: first.identity.id },
    });
    expect(Buffer.from(row.tokenHash)).toEqual(tokenDigest(first.token));
    const second = await auth.login(
      { email, password },
      "127.0.0.1",
      first.token,
    );
    expect(second.token).not.toBe(first.token);
    await expect(auth.require(first.token)).rejects.toMatchObject({
      status: 401,
    });
    const [renewal, logout] = await Promise.allSettled([
      auth.renew(second.token),
      auth.logout(second.token),
    ]);
    expect(logout.status).toBe("fulfilled");
    if (renewal.status === "rejected")
      expect(renewal.reason).toMatchObject({ status: 401 });
    await expect(auth.renew(second.token)).rejects.toMatchObject({
      status: 401,
    });
    const third = await auth.login({ email, password }, "127.0.0.1");
    await client.authSession.update({
      where: { id: third.identity.id },
      data: {
        createdAt: new Date(Date.now() - 120_000),
        idleExpiresAt: new Date(Date.now() - 60_000),
      },
    });
    await expect(auth.renew(third.token)).rejects.toMatchObject({
      status: 401,
    });
    const absolute = await auth.login({ email, password }, "127.0.0.1");
    await client.$executeRaw`
      UPDATE "AuthSession" SET "createdAt"=statement_timestamp()-interval '13 hours',
        "idleExpiresAt"=statement_timestamp()-interval '1 minute',
        "absoluteExpiresAt"=statement_timestamp()-interval '1 minute'
      WHERE id=${absolute.identity.id}::uuid
    `;
    await expect(auth.require(absolute.token)).rejects.toMatchObject({
      status: 401,
    });
    await expect(auth.renew(absolute.token)).rejects.toMatchObject({
      status: 401,
    });
    const account = await repository.findAccount(email);
    if (!account) throw new Error("Fixture account missing");
    await Promise.all(
      Array.from({ length: 7 }, () =>
        repository.issue({ account, digest: tokenDigest(randomUUID()) }),
      ),
    );
    expect(
      await client.authSession.count({
        where: {
          userId: account.id,
          revokedAt: null,
          idleExpiresAt: { gt: new Date() },
        },
      }),
    ).toBe(5);
    await expect(
      auth.login({ email: "unknown@example.test", password }, "127.0.0.1"),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    const disabledEmail = "disabled-fixture@example.test";
    await auth.register({ email: disabledEmail, password }, "127.0.0.1");
    await client.userAccount.update({
      where: { emailNormalized: disabledEmail },
      data: { disabledAt: new Date() },
    });
    await expect(
      auth.login({ email: disabledEmail, password }, "127.0.0.1"),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
  });

  it("enforces entitlement, lease exclusivity, stale fencing and durable quota", async () => {
    if (!databaseUrl) throw new Error("Fixture database missing");
    const modelId = "sensenova-6.8-flash-lite";
    const { catalog } = createSenseNovaCatalog(
      modelId,
      "international",
      true,
      true,
    );
    let calls = 0;
    const provider: AIProvider = {
      id: "fixture",
      async *stream(input) {
        calls++;
        if (input.messages.at(-1)?.content === "fixture provider rejection")
          throw new GenerationError("PROVIDER_RATE_LIMITED");
        yield { type: "text_delta", text: "fixture answer" };
      },
    };
    const account = await client.userAccount.findUniqueOrThrow({
      where: { emailNormalized: email },
    });
    const executor = new AuthenticatedGeneration(
      client,
      databaseUrl,
      provider,
      catalog,
      5,
      account.principalId,
    );
    const rival = new AuthenticatedGeneration(
      client,
      databaseUrl,
      provider,
      catalog,
      1,
    );
    const body = { modelId, text: "fixture question", reasoningEffort: "max" };
    let abandonedRunId: string | undefined;
    const prior = await client.principal.findFirstOrThrow({
      where: { kind: "LOCAL_DEVELOPMENT" },
      select: { id: true },
    });
    const development = new PrismaConversationRepository(client);
    const developmentRunId = randomUUID();
    await development.accept({
      ownerId: prior.id,
      modelId,
      text: "Isolated development fixture",
      key: "development-recovery",
      requestHash: "2".repeat(64),
      runId: developmentRunId,
    });
    try {
      await executor.start();
      await expect(rival.start()).rejects.toThrow("already holds");
      await expect(
        executor.generation.begin(body, account.principalId, "disabled-1"),
      ).rejects.toMatchObject({ code: "GENERATION_UNAVAILABLE" });
      expect(calls).toBe(0);
      await client.userAccount.update({
        where: { id: account.id },
        data: { generationEnabled: true },
      });
      const otherEmail = "second-entitlement-fixture@example.test";
      await repository.register(otherEmail, "fixture-hash");
      const other = await client.userAccount.update({
        where: { emailNormalized: otherEmail },
        data: { generationEnabled: true },
      });
      expect(executor.allows(other.principalId)).toBe(false);
      await expect(
        executor.generation.begin(body, other.principalId, "other-entitlement"),
      ).rejects.toMatchObject({ code: "GENERATION_UNAVAILABLE" });
      expect(calls).toBe(0);
      const prepared = await executor.generation.begin(
        body,
        account.principalId,
        "auth-run-1",
      );
      for await (const item of prepared.session.events())
        await prepared.persistence.observe(item, prepared.session.status);
      expect(
        await client.generationRun.findUnique({
          where: { id: prepared.session.runId },
        }),
      ).toMatchObject({ status: "COMPLETED", reasoningEffort: "max" });
      for (let slot = 2; slot <= 4; slot++) {
        const additional = await executor.generation.begin(
          body,
          account.principalId,
          `auth-run-${slot}`,
        );
        for await (const item of additional.session.events())
          await additional.persistence.observe(item, additional.session.status);
      }
      const abandoned = await executor.generation.begin(
        body,
        account.principalId,
        "abandoned-run-1",
      );
      abandonedRunId = abandoned.session.runId;
      const started = await abandoned.session.events().next();
      if (started.done) throw new Error("Fixture run did not start");
      await abandoned.persistence.observe(started.value, "running");
      await client.generationCoordinator.update({
        where: { realm: "authenticated" },
        data: { epoch: randomUUID() },
      });
      await expect(
        abandoned.persistence.close("cancelled"),
      ).rejects.toMatchObject({ code: "GENERATION_UNAVAILABLE" });
      abandoned.session.cancel();
      await expect(
        executor.generation.begin(body, account.principalId, "stale-run-1"),
      ).rejects.toMatchObject({ code: "GENERATION_UNAVAILABLE" });
    } finally {
      await executor.close();
      await rival.close();
    }
    const replacement = new AuthenticatedGeneration(
      client,
      databaseUrl,
      provider,
      catalog,
      5,
      account.principalId,
    );
    let archivedKey: string | undefined;
    try {
      await replacement.start();
      expect(
        await client.generationRun.findUnique({
          where: { id: abandonedRunId },
        }),
      ).toMatchObject({ status: "INTERRUPTED" });
      expect(
        await client.generationRun.findUnique({
          where: { id: developmentRunId },
        }),
      ).toMatchObject({ status: "PENDING" });
      await expect(
        replacement.generation.begin(body, account.principalId, "quota-run-1"),
      ).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
      const priorAnswer = await client.generationRun.findFirstOrThrow({
        where: { ownerId: account.principalId, status: "COMPLETED" },
        select: {
          conversationId: true,
          assistantMessageId: true,
          idempotencyKey: true,
        },
      });
      await expect(
        replacement.generation.begin(
          {
            modelId: body.modelId,
            conversationId: priorAnswer.conversationId,
            regenerateAssistantId: priorAnswer.assistantMessageId,
          },
          account.principalId,
          "quota-regeneration",
        ),
      ).rejects.toMatchObject({
        code: "QUOTA_EXCEEDED",
      });
      const conversations = new PrismaConversationRepository(client);
      expect(
        await conversations.deleteConversation(
          account.principalId,
          priorAnswer.conversationId,
        ),
      ).toBe("deleted");
      archivedKey = priorAnswer.idempotencyKey;
      expect(
        await rollingAdmissions(
          client,
          account.principalId,
          new Date(Date.now() - 3_600_000),
        ),
      ).toHaveLength(5);
      await expect(
        replacement.generation.begin(
          body,
          account.principalId,
          "quota-after-delete",
        ),
      ).rejects.toMatchObject({
        code: "QUOTA_EXCEEDED",
      });
      expect(calls).toBe(4);
    } finally {
      await replacement.close();
    }
    expect(
      () =>
        new AuthenticatedGeneration(
          client,
          databaseUrl,
          provider,
          catalog,
          null,
        ),
    ).toThrow("requires a restricted principal");
    const pilot = new AuthenticatedGeneration(
      client,
      databaseUrl,
      provider,
      catalog,
      null,
      account.principalId,
    );
    const flash = { ...body, modelId: "sensenova-6.9-flash" };
    try {
      await pilot.start();
      expect(archivedKey).toBeDefined();
      await expect(
        pilot.generation.begin(body, account.principalId, archivedKey),
      ).rejects.toMatchObject({ code: "DUPLICATE_REQUEST" });
      for (let slot = 5; slot < 10; slot++) {
        const selected =
          slot === 5
            ? { ...flash, text: "fixture provider rejection" }
            : slot % 2
              ? flash
              : body;
        const run = await pilot.generation.begin(
          selected,
          account.principalId,
          `pilot-run-${slot}`,
        );
        if (slot === 5)
          await expect(
            pilot.generation.begin(
              body,
              account.principalId,
              "pilot-concurrent",
            ),
          ).rejects.toMatchObject({ code: "CONCURRENCY_LIMIT" });
        for await (const item of run.session.events())
          await run.persistence.observe(item, run.session.status);
        if (slot === 5)
          expect(
            await client.generationRun.findUnique({
              where: { id: run.session.runId },
            }),
          ).toMatchObject({
            status: "FAILED",
            safeErrorCode: "PROVIDER_RATE_LIMITED",
          });
      }
      for (const [index, selected] of [body, flash].entries())
        await expect(
          pilot.generation.begin(
            selected,
            account.principalId,
            `pilot-rolling-${index}`,
          ),
        ).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
      expect(
        await rollingAdmissions(
          client,
          account.principalId,
          new Date(Date.now() - 3_600_000),
        ),
      ).toHaveLength(10);
      expect(calls).toBe(9);
    } finally {
      await pilot.close();
    }
  });
});
