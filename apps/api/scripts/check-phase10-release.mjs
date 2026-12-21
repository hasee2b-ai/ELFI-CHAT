import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { availableParallelism, cpus, totalmem } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import sharp from "sharp";
import { bootstrap } from "../dist/bootstrap.js";
import { PasswordHasher } from "../dist/modules/auth/infrastructure/password-hasher.js";
import {
  localGenerationLimits,
  localOutputTokenLimit,
} from "../dist/modules/generation/application/local-resource-policy.js";
import { createSenseNovaCatalog } from "../dist/modules/generation/infrastructure/sensenova-catalog.js";

const source = new URL(process.env.TEST_DATABASE_URL ?? "about:blank");
assert.match(source.protocol, /^postgres(?:ql)?:$/);
assert.ok(["localhost", "127.0.0.1"].includes(source.hostname));
assert.match(source.pathname, /^\/elfi_phase07_test_[a-f0-9]{12}$/);
assert.equal(source.toString(), process.env.DATABASE_URL);
assert.equal(localGenerationLimits.stallTimeoutMs, 60_000);
assert.equal(localGenerationLimits.overallTimeoutMs, 120_000);
assert.equal(localOutputTokenLimit, 2_000);
const sourceName = source.pathname.slice(1);
const restoreName = "elfi_phase10_restore_" + randomBytes(6).toString("hex");
const restored = new URL(source);
restored.pathname = "/" + restoreName;
const sourceDb = new pg.Client({
  connectionString: source.toString(),
  connectionTimeoutMillis: 2_000,
});
const accounts = ["primary-qa@example.test", "secondary-qa@example.test"];
const password = "synthetic restore and load fixture phrase";
const flash = "sensenova-6.8-flash-lite";
const flash69 = "sensenova-6.9-flash";
const owner = randomUUID();
const foreignOwner = randomUUID();
const conversation = randomUUID();
const userMessage = randomUUID();
const assistantMessage = randomUUID();
const seededRun = randomUUID();
const attachment = randomUUID();
const conversationCount = 240;
const messagesPerConversation = 10;
const tables = [
  "_prisma_migrations",
  "Principal",
  "UserAccount",
  "AuthSession",
  "Conversation",
  "Message",
  "GenerationRun",
  "DeletedGenerationAdmission",
  "ImageAttachment",
  "MessageImage",
  "AuthThrottleBucket",
];
const image = await sharp({
  create: { width: 64, height: 32, channels: 3, background: "#746557" },
})
  .png()
  .toBuffer();
const digest = (value) => createHash("sha256").update(value).digest("hex");
let restoreCreated = false;
let restoreDb;
let app;
await sourceDb.connect();
try {
  await seed();
  const before = await snapshot(sourceDb);
  // The pg tools run in the existing Compose container. Their database names
  // are generated internally and use the container's configured role.
  const backupStarted = performance.now();
  const archive = pgTool(
    'exec pg_dump -U "$POSTGRES_USER" -Fc --no-owner --no-acl -d "$1"',
    sourceName,
  );
  const backupMs = elapsed(backupStarted);
  assert.ok(archive.length > 0);
  await sourceDb.query(`CREATE DATABASE "${restoreName}"`);
  restoreCreated = true;
  const restoreStarted = performance.now();
  pgTool(
    'exec pg_restore -U "$POSTGRES_USER" --exit-on-error --single-transaction --no-owner --no-acl -d "$1"',
    restoreName,
    archive,
  );
  const restoreMs = elapsed(restoreStarted);
  restoreDb = new pg.Client({
    connectionString: restored.toString(),
    connectionTimeoutMillis: 2_000,
    statement_timeout: 5_000,
  });
  await restoreDb.connect();
  assert.deepEqual(
    await snapshot(restoreDb),
    before,
    "restored fixture rows differ",
  );
  const {
    rows: [integrity],
  } = await restoreDb.query(
    `
    SELECT
      (SELECT count(*)::int FROM pg_constraint WHERE contype='f' AND NOT convalidated) AS unvalidated,
      (SELECT count(*)::int FROM "MessageImage" r JOIN "ImageAttachment" a ON a.id=r."attachmentId"
        WHERE a.id=$1 AND a.digest=encode(sha256(a.bytes),'hex') AND r.position=0) AS image_references,
      (SELECT count(*)::int FROM "_prisma_migrations" WHERE finished_at IS NOT NULL) AS migrations
  `,
    [attachment],
  );
  assert.deepEqual(integrity, {
    unvalidated: 0,
    image_references: 1,
    migrations: 9,
  });
  console.log(
    JSON.stringify({
      drill: "backup-restore",
      archiveBytes: archive.length,
      backupMs,
      restoreMs,
      records: Object.fromEntries(
        Object.entries(before).map(([name, table]) => [name, table.count]),
      ),
      postgres: (await restoreDb.query("SHOW server_version")).rows[0]
        .server_version,
      machine: {
        platform: process.platform,
        model: cpus()[0]?.model,
        logicalCpu: availableParallelism(),
        ramGiB: Math.round(totalmem() / 2 ** 30),
      },
    }),
  );

  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  Object.assign(process.env, {
    DATABASE_URL: restored.toString(),
    WEB_ORIGIN: origin,
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: String(port),
    ELFI_AUTH_ENABLED: "true",
    ELFI_AUTH_HTTP_LOOPBACK: "true",
    ELFI_AUTH_REGISTRATION: "false",
    ELFI_AUTH_PAID_INFERENCE: "false",
    ELFI_AUTH_PILOT_NO_DAILY_LIMIT: "false",
    ELFI_AUTH_FLASH_69: "false",
  });
  let calls = 0;
  let started = Promise.withResolvers();
  let finish = Promise.withResolvers();
  const provider = {
    id: "phase10-fixture",
    async *stream({ signal }) {
      calls++;
      yield { type: "text_delta", text: "Synthetic first segment. " };
      started.resolve();
      await Promise.race([
        finish.promise,
        delay(5_000, undefined, { signal, ref: false }),
      ]);
      if (!signal.aborted)
        yield { type: "text_delta", text: "Synthetic final segment." };
    },
  };
  const execution = {
    ...createSenseNovaCatalog(flash, "international", true, true),
    provider,
    dailyLimit: 20,
    allowedPrincipalId: owner,
  };
  app = await bootstrap(execution);
  const headers = {
    Origin: origin,
    "X-Elfi-Request": "1",
    "Content-Type": "application/json",
  };
  function request(route, { cookie, body, extra = {}, raw } = {}) {
    return fetch(origin + route, {
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
      method: body === undefined && raw === undefined ? "GET" : "POST",
      headers: { ...headers, ...extra, ...(cookie ? { Cookie: cookie } : {}) },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
  }
  async function login(email) {
    const response = await request("/v1/auth/login", {
      body: { email, password },
    });
    assert.equal(response.status, 200);
    await response.arrayBuffer();
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie?.startsWith("elfi_loopback_session="));
    return cookie;
  }
  const cookie = await login(accounts[0]);
  const foreignCookie = await login(accounts[1]);
  const routes = [
    ["/v1/auth/session", {}],
    ["/v1/conversations?limit=20", {}],
    [`/v1/conversations/${conversation}`, {}],
    ["/v1/conversations/search", { body: { q: "synthetic release" } }],
    [`/v1/conversations/${conversation}/export?format=md`, {}],
    [`/v1/attachments/${attachment}`, {}],
  ];
  for (const [route, input] of routes) {
    const response = await request(route, { cookie, ...input });
    assert.equal(response.status, 200, route);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (route.includes("/attachments/")) assert.deepEqual(bytes, image);
    if (route.includes("/export")) {
      const text = bytes.toString();
      const question = text.indexOf("Synthetic question");
      assert.ok(question >= 0 && question < text.indexOf("Synthetic answer"));
    }
  }
  for (const route of [
    `/v1/conversations/${conversation}`,
    `/v1/attachments/${attachment}`,
    `/v1/conversations/${conversation}/export?format=md`,
    `/v1/runs/${seededRun}`,
  ]) {
    const result = await request(route, { cookie: foreignCookie });
    assert.equal(result.status, 404, route);
    await result.arrayBuffer();
  }
  for (const concurrency of [1, 4, 8]) {
    const stats = await measure(restoreDb, concurrency, 48, (index) => {
      const [route, input] = routes[index % routes.length];
      return request(route, { cookie, ...input });
    });
    console.log(JSON.stringify({ drill: "authenticated-read-mix", ...stats }));
    assert.equal(stats.failures, 0);
  }
  await Promise.all(
    Array.from({ length: 4 }, (_, index) => ({
      index,
      title: "Synthetic edited title " + index,
    })).map(async ({ title }) => {
      const response = await request(
        `/v1/conversations/${conversation}/update`,
        { cookie, body: { title } },
      );
      assert.equal(response.status, 200);
      await response.arrayBuffer();
    }),
  );
  const invalidImage = await request("/v1/attachments", {
    cookie,
    raw: Buffer.from("synthetic non-image"),
    extra: { "Content-Type": "application/octet-stream" },
  });
  assert.equal(invalidImage.status, 400);
  await invalidImage.arrayBuffer();
  const uploadStats = await measure(restoreDb, 2, 4, () =>
    request("/v1/attachments", {
      cookie,
      raw: image,
      extra: {
        "Content-Type": "application/octet-stream",
        "X-Elfi-Filename": "synthetic.png",
      },
    }),
  );
  console.log(
    JSON.stringify({ drill: "validated-image-upload", ...uploadStats }),
  );
  assert.equal(uploadStats.failures, 0);

  await restoreDb.query(
    `UPDATE "ImageAttachment" SET "expiresAt" = statement_timestamp() - interval '1 second' WHERE "expiresAt" IS NOT NULL`,
  );
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { PrismaClient } = await import("../dist/generated/prisma/index.js");
  const { PrismaImageStore } =
    await import("../dist/modules/conversations/infrastructure/prisma-image-store.js");
  const cleanupClient = new PrismaClient({
    adapter: new PrismaPg({ connectionString: restored.toString() }),
  });
  try {
    assert.equal(await new PrismaImageStore(cleanupClient).cleanup(), 4);
    const remainingImage = await request(`/v1/attachments/${attachment}`, {
      cookie,
    });
    assert.equal(remainingImage.status, 200);
    assert.deepEqual(Buffer.from(await remainingImage.arrayBuffer()), image);
  } finally {
    await cleanupClient.$disconnect();
  }

  function generation(key) {
    return request("/v1/runs", {
      cookie,
      body: {
        text: "Synthetic release request",
        modelId: flash,
        reasoningEffort: "none",
      },
      extra: { "Idempotency-Key": key },
    });
  }
  const admittedKey = randomUUID();
  const firstStarted = performance.now();
  const running = await generation(admittedKey);
  assert.equal(running.status, 200);
  await Promise.race([
    started.promise,
    delay(5_000, undefined, { ref: false }).then(() => {
      throw Error("Fixture did not start");
    }),
  ]);
  const firstDeltaMs = elapsed(firstStarted);
  const rejections = [];
  try {
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        const result = await generation(randomUUID());
        assert.equal(result.status, 429);
        assert.equal((await result.json()).error.code, "CONCURRENCY_LIMIT");
        rejections.push(result.status);
      }),
    );
  } finally {
    finish.resolve();
  }
  const complete = await running.text();
  assert.equal(complete.match(/event: run.completed/g)?.length, 1);
  assert.match(complete, /Synthetic final segment/);
  const repeated = await generation(admittedKey);
  assert.equal(repeated.status, 409);
  assert.equal((await repeated.json()).error.code, "DUPLICATE_REQUEST");
  assert.equal(calls, 1);
  console.log(
    JSON.stringify({
      drill: "mock-stream-contention",
      firstDeltaMs,
      terminalMs: elapsed(firstStarted),
      accepted: 1,
      concurrencyRejections: rejections.length,
      duplicateRejections: 1,
    }),
  );

  started = Promise.withResolvers();
  finish = Promise.withResolvers();
  const interruptedKey = randomUUID();
  const interrupted = await generation(interruptedKey);
  assert.equal(interrupted.status, 200);
  await Promise.race([
    started.promise,
    delay(5_000, undefined, { ref: false }).then(() => {
      throw Error("Interruptible fixture did not start");
    }),
  ]);
  const { rows: leases } = await restoreDb.query(`
    SELECT DISTINCT pid FROM pg_locks WHERE locktype='advisory' AND granted
      AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
  `);
  assert.equal(leases.length, 1);
  await restoreDb.query("SELECT pg_terminate_backend($1)", [leases[0].pid]);
  await interrupted.text();
  const denied = await generation(randomUUID());
  assert.equal(denied.status, 403);
  await denied.arrayBuffer();
  await app.close();
  app = undefined;
  app = await bootstrap(execution);
  const { rows: outcomes } = await restoreDb.query(
    `
    SELECT status, "safeErrorCode" FROM "GenerationRun" WHERE "idempotencyKey"=$1
  `,
    [interruptedKey],
  );
  assert.deepEqual(outcomes, [
    { status: "INTERRUPTED", safeErrorCode: "PROCESS_INTERRUPTED" },
  ]);
  const sessions = await request("/v1/auth/session", { cookie });
  assert.equal(sessions.status, 200);
  await sessions.arrayBuffer();
  assert.equal(calls, 2, "lease restart replayed provider request");
  const {
    rows: [{ count }],
  } = await restoreDb.query(
    `
    SELECT count(*)::int FROM "GenerationRun" WHERE "ownerId"=$1 AND "acceptedAt" > now()-interval '1 hour'
  `,
    [owner],
  );
  assert.equal(count, 2);
  console.log(
    JSON.stringify({
      drill: "executor-loss",
      outcome: "INTERRUPTED",
      durableAdmissions: count,
      providerReplay: 0,
      sessionRestored: true,
    }),
  );
} finally {
  try {
    try {
      await app?.close();
    } finally {
      await restoreDb?.end();
      if (restoreCreated)
        await sourceDb.query(`DROP DATABASE "${restoreName}"`);
    }
  } finally {
    await sourceDb.end();
  }
}

function pgTool(command, database, input) {
  const result = spawnSync(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "postgres",
      "sh",
      "-ec",
      command,
      "phase10",
      database,
    ],
    {
      input,
      maxBuffer: 16 * 1024 * 1024,
      timeout: 30_000,
      windowsHide: true,
    },
  );
  if (result.status !== 0)
    throw Error("PostgreSQL backup utility failed on a disposable database");
  return result.stdout;
}

function elapsed(start) {
  return Number((performance.now() - start).toFixed(2));
}

async function availablePort() {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function snapshot(db) {
  const records = {};
  for (const table of tables) {
    const { rows } = await db.query(
      `SELECT to_jsonb(t)::text AS row FROM "${table}" t ORDER BY 1`,
    );
    records[table] = {
      count: rows.length,
      sha256: digest(JSON.stringify(rows)),
    };
  }
  return records;
}

async function measure(db, concurrency, requests, perform) {
  const start = performance.now();
  const cpu = process.cpuUsage();
  const durations = [];
  let cursor = 0;
  let failures = 0;
  let responseBytes = 0;
  let peakConnections = 0;
  let peakLockWaiters = 0;
  let peakRss = process.memoryUsage().rss;
  let stopped = false;
  const sample = (async () => {
    while (!stopped) {
      const {
        rows: [observation],
      } = await db.query(`
        SELECT count(*)::int AS connections, count(*) FILTER (WHERE wait_event_type='Lock')::int AS waiting
        FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
      `);
      peakConnections = Math.max(peakConnections, observation.connections);
      peakLockWaiters = Math.max(peakLockWaiters, observation.waiting);
      peakRss = Math.max(peakRss, process.memoryUsage().rss);
      await delay(25);
    }
  })();
  try {
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (cursor < requests) {
          const index = cursor++;
          const sent = performance.now();
          try {
            const result = await perform(index);
            if (!result.ok) failures++;
            responseBytes += (await result.arrayBuffer()).byteLength;
          } catch {
            failures++;
          }
          durations.push(elapsed(sent));
        }
      }),
    );
  } finally {
    stopped = true;
    await sample;
  }
  const used = process.cpuUsage(cpu);
  durations.sort((a, b) => a - b);
  const percentile = (fraction) =>
    durations[Math.ceil(requests * fraction) - 1];
  return {
    concurrency,
    requests,
    failures,
    requestsPerSecond: Number(((requests * 1000) / elapsed(start)).toFixed(1)),
    medianMs: percentile(0.5),
    p95Ms: percentile(0.95),
    responseBytes,
    peakConnections,
    peakLockWaiters,
    processCpuMs: Math.round((used.user + used.system) / 1000),
    peakRssMiB: Math.round(peakRss / 2 ** 20),
  };
}

async function seed() {
  const hash = await new PasswordHasher().hash(password);
  await sourceDb.query(
    `INSERT INTO "Principal" (id,kind) VALUES ($1,'AUTHENTICATED_USER'),($2,'AUTHENTICATED_USER')`,
    [owner, foreignOwner],
  );
  await sourceDb.query(
    `
    INSERT INTO "UserAccount" (id,"principalId","emailNormalized","passwordHash","preferredModelId","generationEnabled")
    VALUES (gen_random_uuid(),$1,$3,$5,$6,true),(gen_random_uuid(),$2,$4,$5,$7,false)
  `,
    [owner, foreignOwner, ...accounts, hash, flash, flash69],
  );
  await sourceDb.query(
    `
    INSERT INTO "AuthSession" (id,"userId","tokenHash","idleExpiresAt","absoluteExpiresAt")
    SELECT gen_random_uuid(),id,$1,now()+interval '30 minutes',now()+interval '12 hours'
    FROM "UserAccount" WHERE "principalId"=$2
  `,
    [randomBytes(32), owner],
  );
  await sourceDb.query(
    `
    INSERT INTO "Conversation" (id,"ownerId",title,"pinnedAt","nextMessageSequence")
    VALUES ($1,$2,'Synthetic release reference',now(),3)
  `,
    [conversation, owner],
  );
  await sourceDb.query(
    `
    INSERT INTO "Conversation" (id,"ownerId",title,"pinnedAt","lastActivityAt","nextMessageSequence")
    SELECT gen_random_uuid(),$1,'Synthetic release '||n,
      CASE WHEN n%10=0 THEN now()-n*interval '1 minute' END,
      now()-n*interval '1 minute',$3::int+1 FROM generate_series(1,$2) n
  `,
    [owner, conversationCount, messagesPerConversation],
  );
  await sourceDb.query(
    `
    INSERT INTO "Message" (id,"conversationId",sequence,role,content)
    SELECT gen_random_uuid(),c.id,n,'USER',repeat('Synthetic history. ',8)
    FROM "Conversation" c CROSS JOIN generate_series(1,$3) n WHERE c."ownerId"=$1 AND c.id<>$2
  `,
    [owner, conversation, messagesPerConversation],
  );
  await sourceDb.query(
    `
    INSERT INTO "Message" (id,"conversationId",sequence,role,content)
    VALUES ($1,$3,1,'USER','Synthetic question'),($2,$3,2,'ASSISTANT','Synthetic answer')
  `,
    [userMessage, assistantMessage, conversation],
  );
  await sourceDb.query(
    `
    INSERT INTO "GenerationRun" (id,"ownerId","conversationId","userMessageId","assistantMessageId","modelId","reasoningEffort",status,"idempotencyKey","requestHash","acceptedAt","finishedAt","inputTokens","outputTokens","totalTokens")
    VALUES ($1,$2,$3,$4,$5,$6,'low','COMPLETED','synthetic-existing',repeat('a',64),now()-interval '2 days',now()-interval '2 days',10,5,15)
  `,
    [seededRun, owner, conversation, userMessage, assistantMessage, flash],
  );
  await sourceDb.query(
    `
    INSERT INTO "DeletedGenerationAdmission" ("ownerId","idempotencyKey","requestHash","acceptedAt","totalTokens","modelId")
    VALUES ($1,'synthetic-archived',repeat('b',64),now()-interval '2 days',15,$2)
  `,
    [owner, flash69],
  );
  await sourceDb.query(
    `
    INSERT INTO "ImageAttachment" (id,"ownerId","mediaType",filename,width,height,size,digest,bytes)
    VALUES ($1,$2,'image/png','synthetic-reference.png',64,32,$3,$4,$5)
  `,
    [attachment, owner, image.length, digest(image), image],
  );
  await sourceDb.query(
    `
    INSERT INTO "MessageImage" ("messageId","conversationId","ownerId","attachmentId",position)
    VALUES ($1,$2,$3,$4,0)
  `,
    [userMessage, conversation, owner, attachment],
  );
  const key = Buffer.from(digest("login-identity:" + accounts[0]), "hex");
  await sourceDb.query(
    `INSERT INTO "AuthThrottleBucket" (key,shard,attempts,"expiresAt") VALUES ($1,$2,1,now()+interval '15 minutes')`,
    [key, key[0] % 128],
  );
}
