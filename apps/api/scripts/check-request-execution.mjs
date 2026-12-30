import assert from "node:assert/strict";
import { execFile, fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { after, before, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/index.js";
import { AuthenticatedGeneration } from "../dist/modules/auth/infrastructure/authenticated-generation.js";
import { PrismaAuthRepository } from "../dist/modules/auth/infrastructure/prisma-auth-repository.js";
import { PasswordHasher } from "../dist/modules/auth/infrastructure/password-hasher.js";
import { RequestExecutionStore } from "../dist/modules/auth/infrastructure/request-execution-store.js";
import { syntheticCatalog } from "../dist/modules/auth/infrastructure/request-execution-fixture.js";
import { localGenerationLimits } from "../dist/modules/generation/application/local-resource-policy.js";
import {
  flash,
  flashLite,
} from "../dist/modules/generation/infrastructure/sensenova-catalog.js";
import sharp from "sharp";
import pg from "pg";

const source = new URL(process.env.TEST_DATABASE_URL);
assert.equal(process.env.DATABASE_URL, source.toString());
assert.ok(["127.0.0.1", "localhost"].includes(source.hostname));
assert.match(source.pathname, /^\/elfi_request_test_[0-9a-f]{12}$/);
assert.equal(
  Object.keys(process.env).some((key) => /^SENSENOVA_/i.test(key)),
  false,
);
const webOrigin = "http://127.0.0.1:3009";
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: source.toString(), max: 3 }),
});
const store = new RequestExecutionStore(db);
const fixturePassword = "isolated fixture passphrase only";
const fixturePath = fileURLToPath(
  new URL("./request-execution-worker.mjs", import.meta.url),
);
const operatorPath = fileURLToPath(
  new URL("./request-execution-operator.mjs", import.meta.url),
);
const exec = promisify(execFile);
const workers = [];
let a, b, c, alice, bob;

async function freePort() {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  if (port === 4000) return freePort();
  return port;
}

async function worker(action, name, delay = 0, args = []) {
  const port = await freePort();
  const url = new URL(source);
  url.searchParams.set("application_name", "elfi-request-" + name);
  const env = {
    ...process.env,
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: String(port),
    WEB_ORIGIN: webOrigin,
    DATABASE_URL: url.toString(),
    TEST_DATABASE_URL: url.toString(),
    ELFI_AUTH_ENABLED: "true",
    ELFI_AUTH_HTTP_LOOPBACK: "true",
    ELFI_AUTH_REGISTRATION: "false",
    ELFI_AUTH_PAID_INFERENCE: "false",
    ELFI_AUTH_EXECUTION_MODE: "request-scoped",
    ELFI_AUTH_DAILY_CEILING: "20",
    ELFI_AUTH_REQUEST_FIXTURE_DELAY_MS: String(delay),
  };
  const child = fork(fixturePath, [action, ...args], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env,
  });
  workers.push(child);
  const message = await Promise.race([
    once(child, "message", { signal: AbortSignal.timeout(30_000) }).then(
      ([value]) => value,
    ),
    once(child, "exit").then(() => {
      throw new Error("Fixture worker exited during startup");
    }),
  ]);
  return { child, origin: "http://127.0.0.1:" + port, message, env };
}

async function operator(action, runId) {
  const { stdout } = await exec(
    process.execPath,
    [operatorPath, action, runId],
    {
      env: b.env,
      timeout: 8_000,
    },
  );
  return JSON.parse(stdout);
}

async function kill(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit", { signal: AbortSignal.timeout(5_000) });
  // Simulate process loss consistently. On Linux SIGTERM runs Nest's shutdown
  // hooks, which can wait for the stream this fixture is trying to interrupt.
  child.kill("SIGKILL");
  await exited;
}

function call(
  api,
  route,
  { owner, body, key, signal, trusted = true, raw = false } = {},
) {
  const headers = owner ? { Cookie: owner.cookie } : {};
  if (body !== undefined) {
    headers["Content-Type"] = raw
      ? "application/octet-stream"
      : "application/json";
    if (trusted) {
      headers.Origin = webOrigin;
      headers["X-Elfi-Request"] = "1";
    }
  }
  if (key) headers["Idempotency-Key"] = key;
  return fetch(api.origin + route, {
    headers,
    method: body === undefined ? "GET" : "POST",
    body: raw ? body : body === undefined ? undefined : JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(25_000),
    redirect: "error",
  });
}

async function owner(api, email) {
  const repo = new PrismaAuthRepository(db);
  await repo.register(email, await new PasswordHasher().hash(fixturePassword));
  const account = await db.userAccount.update({
    where: { emailNormalized: email },
    data: { generationEnabled: true },
  });
  const login = await call(api, "/v1/auth/login", {
    body: { email, password: fixturePassword },
  });
  assert.equal(login.status, 200);
  await login.json();
  const { id: sessionId } = await db.authSession.findFirstOrThrow({
    where: { userId: account.id },
  });
  return {
    id: account.id,
    principalId: account.principalId,
    sessionId,
    cookie: login.headers.getSetCookie()[0].split(";")[0],
  };
}

function submit(
  api,
  owner,
  key = randomUUID(),
  body = { modelId: flashLite, text: "Fixture prompt" },
  signal,
) {
  return call(api, "/v1/runs", { owner, key, body, signal });
}

async function* frames(response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^text\/event-stream/);
  let buffer = "";
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += value;
      let boundary;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = block
          .split("\n")
          .find((line) => line.startsWith("data: "));
        if (data) yield JSON.parse(data.slice(6));
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function observed(response) {
  const stream = frames(response);
  const first = (await stream.next()).value;
  assert.equal(first.type, "run.started");
  const delta = (await stream.next()).value;
  assert.equal(delta.type, "message.delta");
  return { ...first, stream };
}

async function terminal(stream) {
  let last;
  for await (const item of stream) last = item;
  return last;
}

async function waitFor(action, predicate, timeoutMs = 8_000) {
  const end = performance.now() + timeoutMs;
  do {
    const value = await action();
    if (predicate(value)) return value;
    await wait(40);
  } while (performance.now() < end);
  throw new Error("Timed out waiting for fixture condition.");
}

function row(runId) {
  return db.requestExecution.findUniqueOrThrow({ where: { runId } });
}

function expire(runId) {
  return db.$executeRaw`UPDATE "RequestExecution" SET "leaseUntil" = "acceptedAt" WHERE "runId" = ${runId}::uuid`;
}

async function recoverThrough(api, owner, runId) {
  const result = await call(api, "/v1/runs/" + runId, { owner });
  assert.equal(result.status, 200);
  return (await result.json()).data;
}

function claim(row) {
  return {
    id: row.sessionId,
    principalId: row.ownerId,
    runId: row.runId,
    invocationId: row.invocationId,
    fence: row.fence,
  };
}

before(async () => {
  [a, b, c] = await Promise.all([
    worker("serve", "a", 9_000),
    worker("serve", "b"),
    worker("serve", "c", 9_000),
  ]);
  alice = await owner(a, "request-alice@example.test");
  bob = await owner(b, "request-bob@example.test");
});
after(async () => {
  await Promise.all(workers.map(kill));
  await db.$disconnect();
});

test("initializes independent workers without an advisory lock or idle execution queries", async () => {
  const activeQueries = () => db.$queryRaw`
    SELECT pid, query_start::text AS started
    FROM pg_stat_activity WHERE application_name LIKE 'elfi-request-%' ORDER BY pid
  `;
  const first = await activeQueries();
  assert.ok(first.length >= 2);
  await wait(3_150);
  assert.deepEqual(await activeQueries(), first);
  const [locks] = await db.$queryRaw`
    SELECT count(*)::int AS total FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
    WHERE l.locktype = 'advisory' AND a.datname = current_database()
  `;
  assert.equal(locks.total, 0);
  assert.equal(await db.requestExecution.count(), 0);
  console.log(
    "Idle sample: 3.15 seconds, unchanged query starts, zero advisory locks and zero attempts.",
  );
});

test("blocks persistent ownership and legacy updates in a sealed request realm", async () => {
  const persistent = new AuthenticatedGeneration(
    db,
    source.toString(),
    {
      id: "sealed-test",
      async *stream() {
        throw new Error("unexpected synthetic dispatch");
      },
    },
    syntheticCatalog.catalog,
    10,
    undefined,
    localGenerationLimits,
  );
  try {
    await assert.rejects(persistent.start(), /request-scoped/);
    await assert.rejects(
      db.generationCoordinator.update({
        where: { realm: "authenticated" },
        data: { epoch: randomUUID() },
      }),
    );
  } finally {
    await persistent.close();
  }
});

test("admits one independent request and preserves idempotency, ownership, renewal and cross-process cancellation", async () => {
  const key = randomUUID();
  const results = await Promise.all([
    submit(a, alice, key),
    submit(c, alice, key),
  ]);
  const accepted = results.find((item) => item.status === 200);
  const rejected = results.find((item) => item.status === 409);
  assert.ok(accepted && rejected);
  assert.equal((await rejected.json()).error.code, "DUPLICATE_REQUEST");
  const { runId, stream } = await observed(accepted);
  const job = await row(runId);
  assert.ok([a.child.pid, c.child.pid].includes(job.processId));
  await verifyCancellation(runId, stream, job, key);
});

async function verifyCancellation(runId, stream, job, key) {
  const conflict = await submit(b, alice, key, {
    modelId: flash,
    text: "Different intent",
  });
  assert.equal((await conflict.json()).error.code, "IDEMPOTENCY_CONFLICT");
  for (const owner of [alice, bob]) {
    const blocked = await submit(b, owner);
    assert.equal((await blocked.json()).error.code, "CONCURRENCY_LIMIT");
  }
  const foreign = await call(b, "/v1/runs/" + runId + "/cancel", {
    owner: bob,
    body: {},
  });
  assert.equal(foreign.status, 404);
  const forbidden = await call(b, "/v1/runs/" + runId + "/cancel", {
    owner: alice,
    body: {},
    trusted: false,
  });
  assert.equal(forbidden.status, 403);
  await waitFor(
    () => row(runId),
    (current) => current.leaseUntil > job.leaseUntil,
  );
  const ended = terminal(stream);
  for (let i = 0; i < 2; i++)
    assert.equal(
      (
        await call(b, "/v1/runs/" + runId + "/cancel", {
          owner: alice,
          body: {},
        })
      ).status,
      204,
    );
  assert.equal((await ended).type, "run.cancelled");
  assert.equal((await row(runId)).releaseEvidence, "SYNTHETIC_STOPPED");
  const saved = await recoverThrough(b, alice, runId);
  assert.equal(saved.status, "CANCELLED");
  assert.equal(saved.totalTokens, 7);
}

test("transport abort is distinct from durable cancellation and retains reported partial output", async () => {
  const controller = new AbortController();
  const { runId, stream } = await observed(
    await submit(a, alice, undefined, undefined, controller.signal),
  );
  await waitFor(
    () => db.generationRun.findUnique({ where: { id: runId } }),
    (run) => run?.totalTokens === 7,
  );
  controller.abort();
  await stream.next().catch(() => undefined);
  await waitFor(
    () => row(runId),
    (record) => record.releasedAt,
  );
  assert.equal((await row(runId)).cancelAt, null);
  const run = await db.generationRun.findUniqueOrThrow({
    where: { id: runId },
    include: { assistantMessage: true },
  });
  assert.equal(run.status, "CANCELLED");
  assert.equal(
    run.assistantMessage.content,
    "Synthetic request-scoped answer.",
  );
  assert.equal(run.totalTokens, 7);
});

test("process loss before the grant recovers without replay", async () => {
  const key = randomUUID();
  const child = await worker("reserve", "before", 0, [
    alice.id,
    alice.sessionId,
    key,
  ]);
  const { runId } = child.message;
  const attempt = await row(runId);
  assert.equal(attempt.dispatchAt, null);
  await kill(child.child);
  await expire(runId);
  assert.equal((await recoverThrough(b, alice, runId)).status, "INTERRUPTED");
  assert.equal((await row(runId)).releaseEvidence, "NO_DISPATCH");
  const replay = await submit(b, alice, key, {
    modelId: flashLite,
    text: "Interrupted fixture",
  });
  assert.equal((await replay.json()).error.code, "DUPLICATE_REQUEST");
  await assert.rejects(store.grantDispatch(claim(attempt)), /Storage/i);
});

test("committed grant with no dispatch acknowledgement quarantines until verified synthetic process exit", async () => {
  const child = await worker("grant", "unacknowledged", 0, [
    alice.id,
    alice.sessionId,
    randomUUID(),
  ]);
  const { runId } = child.message;
  await waitFor(
    () => row(runId),
    (record) => record.dispatchAt,
  );
  await expire(runId);
  assert.equal((await recoverThrough(b, alice, runId)).status, "INTERRUPTED");
  assert.equal(
    (await row(runId)).quarantineReason,
    "LEASE_EXPIRED_AFTER_GRANT",
  );
  const inspection = await operator("inspect", runId);
  assert.equal(
    inspection.execution.quarantineReason,
    "LEASE_EXPIRED_AFTER_GRANT",
  );
  assert.equal(inspection.execution.releasedAt, null);
  await assert.rejects(operator("acknowledge-exited", runId), { code: 1 });
  assert.deepEqual(
    (await (await call(b, "/v1/models", { owner: alice })).json()).data.models,
    [],
  );
  assert.equal(
    (await (await submit(b, bob)).json()).error.code,
    "GENERATION_UNAVAILABLE",
  );
  await kill(child.child);
  assert.equal(
    (await operator("acknowledge-exited", runId)).outcome,
    "released",
  );
  assert.equal(
    (await operator("acknowledge-exited", runId)).outcome,
    "already_released",
  );
  assert.equal((await row(runId)).releaseEvidence, "SYNTHETIC_PROCESS_EXIT");
  assert.ok((await row(runId)).releasedBy);
});

test("kills a streaming worker, preserves its partial and usage and rejects every stale mutation", async () => {
  const { runId, stream } = await observed(await submit(a, alice));
  const saved = await waitFor(
    () => db.generationRun.findUnique({ where: { id: runId } }),
    (run) => run?.totalTokens === 7,
  );
  const custody = claim(await row(runId));
  const reader = terminal(stream).catch(() => undefined);
  await kill(a.child);
  await reader;
  await expire(runId);
  assert.equal((await recoverThrough(c, alice, runId)).status, "INTERRUPTED");
  assert.equal((await row(runId)).releasedAt, null);
  await assert.rejects(store.renew(custody), /Storage/i);
  await assert.rejects(
    db.$transaction((tx) => store.assertOwned(tx, custody)),
    /Storage/i,
  );
  await assert.rejects(
    db.$transaction((tx) =>
      store.finish(
        tx,
        custody,
        {
          runId,
          status: "COMPLETED",
          content: "stale write",
          totalDurationMs: 1,
        },
        true,
      ),
    ),
    /Storage/i,
  );
  const history = await call(c, "/v1/conversations/" + saved.conversationId, {
    owner: alice,
  });
  assert.equal(history.status, 200);
  assert.match(await history.text(), /Synthetic request-scoped answer/);
  assert.equal((await recoverThrough(c, alice, runId)).totalTokens, 7);
  assert.equal(
    (
      await call(c, "/v1/conversations/" + saved.conversationId + "/delete", {
        owner: alice,
        body: {},
      })
    ).status,
    204,
  );
  const archived = await db.deletedGenerationAdmission.findUniqueOrThrow({
    where: {
      ownerId_idempotencyKey: {
        ownerId: alice.principalId,
        idempotencyKey: saved.idempotencyKey,
      },
    },
  });
  assert.equal(archived.totalTokens, 7);
  assert.equal((await row(runId)).releasedAt, null);
  assert.equal(await store.recoverSynthetic(runId), "released");
  a = await worker("serve", "replacement", 9_000);
});

test("terminal commit and independent cancellation agree with the stored winner", async () => {
  const { runId, stream } = await observed(await submit(b, bob));
  const [end, cancelled] = await Promise.all([
    terminal(stream),
    call(c, "/v1/runs/" + runId + "/cancel", { owner: bob, body: {} }),
  ]);
  assert.equal(cancelled.status, 204);
  const run = await recoverThrough(c, bob, runId);
  assert.ok(["CANCELLED", "COMPLETED"].includes(run.status));
  assert.equal(
    end.type,
    run.status === "CANCELLED" ? "run.cancelled" : "run.completed",
  );
  assert.ok((await row(runId)).releasedAt);
});

test("bounded lock contention during renew/cancel aborts the invocation and fails closed", async () => {
  const { runId, stream } = await observed(await submit(a, alice));
  const locker = new pg.Client({ connectionString: source.toString() });
  await locker.connect();
  try {
    await locker.query("BEGIN");
    await locker.query(
      'LOCK TABLE "RequestExecution" IN ACCESS EXCLUSIVE MODE',
    );
    const cancellation = await call(b, "/v1/runs/" + runId + "/cancel", {
      owner: alice,
      body: {},
    });
    assert.equal(cancellation.status, 503);
    const ended = await terminal(stream);
    assert.equal(ended.code, "STORAGE_UNAVAILABLE");
  } finally {
    await locker.query("ROLLBACK");
    await locker.end();
  }
  await expire(runId);
  await recoverThrough(c, alice, runId);
  assert.equal(
    (await row(runId)).quarantineReason,
    "LEASE_EXPIRED_AFTER_GRANT",
  );
  await kill(a.child);
  assert.equal(await store.recoverSynthetic(runId), "released");
});

test("retains private attachment access and historical images across Flash switching, regeneration and forks", async () => {
  const png = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "blue" },
  })
    .png()
    .toBuffer();
  const upload = await call(b, "/v1/attachments", {
    owner: alice,
    raw: true,
    body: png,
  });
  assert.equal(upload.status, 201);
  const attachmentId = (await upload.json()).data.id;
  const foreign = await call(b, "/v1/attachments/" + attachmentId, {
    owner: bob,
  });
  assert.equal(foreign.status, 404);
  const unsupported = await submit(b, alice, randomUUID(), {
    text: "Image",
    modelId: flash,
    attachmentIds: [attachmentId],
  });
  assert.equal(
    (await unsupported.json()).error.code,
    "IMAGE_INPUT_UNAVAILABLE",
  );
  const first = await observed(
    await submit(b, alice, randomUUID(), {
      text: "Fixture image",
      modelId: flashLite,
      attachmentIds: [attachmentId],
    }),
  );
  assert.equal((await terminal(first.stream)).type, "run.completed");
  const next = await observed(
    await submit(b, alice, randomUUID(), {
      text: "Text continuation",
      modelId: flash,
      conversationId: first.conversationId,
    }),
  );
  assert.equal((await terminal(next.stream)).type, "run.completed");
  const regenerated = await observed(
    await submit(b, alice, randomUUID(), {
      modelId: flashLite,
      conversationId: first.conversationId,
      regenerateAssistantId: next.assistantMessageId,
    }),
  );
  assert.equal((await terminal(regenerated.stream)).type, "run.completed");
  const forked = await observed(
    await submit(b, alice, randomUUID(), {
      modelId: flash,
      text: "Edited text",
      conversationId: first.conversationId,
      editUserMessageId: next.userMessageId,
    }),
  );
  assert.equal((await terminal(forked.stream)).type, "run.completed");
  assert.notEqual(forked.conversationId, first.conversationId);
  assert.equal(await db.messageImage.count({ where: { attachmentId } }), 2);
  assert.equal((await recoverThrough(c, alice, next.runId)).modelId, flash);
  assert.equal(
    (await recoverThrough(b, alice, regenerated.runId)).modelId,
    flashLite,
  );
});

test("cancellation committed before the grant denies dispatch and leaves the admission charge", async () => {
  const child = await worker("reserve", "cancel-before", 0, [
    bob.id,
    bob.sessionId,
    randomUUID(),
  ]);
  const { runId } = child.message;
  const cancellation = await call(b, "/v1/runs/" + runId + "/cancel", {
    owner: bob,
    body: {},
  });
  assert.equal(cancellation.status, 204);
  const attempt = await row(runId);
  assert.ok(attempt.cancelAt);
  assert.equal(await store.grantDispatch(claim(attempt)), false);
  await kill(child.child);
  await expire(runId);
  assert.equal((await recoverThrough(b, bob, runId)).status, "INTERRUPTED");
  assert.equal((await row(runId)).releaseEvidence, "NO_DISPATCH");
});

test("an independent logout revokes an active streaming session within the renewal interval", async () => {
  const temporary = await owner(b, "request-revoked@example.test");
  const { runId, stream } = await observed(await submit(c, temporary));
  assert.equal(
    (await call(b, "/v1/auth/logout", { owner: temporary, body: {} })).status,
    204,
  );
  assert.equal((await terminal(stream)).type, "run.cancelled");
  assert.equal(
    (await call(b, "/v1/runs/" + runId, { owner: temporary })).status,
    401,
  );
  assert.equal((await row(runId)).releaseEvidence, "SYNTHETIC_STOPPED");
});

test("rolling and UTC daily limits include archived admissions and reject before another attempt", async () => {
  const prior = await db.requestExecution.count();
  const rolling = await submit(b, alice);
  assert.equal(rolling.status, 429);
  assert.equal((await rolling.json()).error.code, "QUOTA_EXCEEDED");
  for (let index = prior; index < 20; index++) {
    await db.deletedGenerationAdmission.create({
      data: {
        ownerId: bob.principalId,
        idempotencyKey: randomUUID(),
        requestHash: "a".repeat(64),
        acceptedAt: new Date(),
        modelId: flashLite,
      },
    });
  }
  const fresh = await owner(b, "request-daily@example.test");
  const daily = await submit(c, fresh);
  assert.equal(daily.status, 429);
  assert.equal((await daily.json()).error.code, "QUOTA_EXCEEDED");
  assert.equal(await db.requestExecution.count(), prior);
});
