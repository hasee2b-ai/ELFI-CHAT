import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { NestFactory } from "@nestjs/core";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { PrismaClient } from "../dist/generated/prisma/index.js";
import { ErrorFilter } from "../dist/http/error.filter.js";
import { Authentication } from "../dist/modules/auth/application/authentication.js";
import { tokenDigest } from "../dist/modules/auth/application/policy.js";
import { authGenerationPolicy } from "../dist/modules/auth/infrastructure/auth-generation-policy.js";
import { PasswordHasher } from "../dist/modules/auth/infrastructure/password-hasher.js";
import { PrismaAuthRepository } from "../dist/modules/auth/infrastructure/prisma-auth-repository.js";
import { PrismaAuthThrottle } from "../dist/modules/auth/infrastructure/prisma-auth-throttle.js";
import { RequestScopedGeneration } from "../dist/modules/auth/infrastructure/request-scoped-generation.js";
import { authBoundary } from "../dist/modules/auth/presentation/auth-http.js";
import {
  AuthenticatedController,
  authenticatedServices,
} from "../dist/modules/auth/presentation/authenticated-controller.js";
import { remoteIngress } from "../dist/modules/auth/presentation/remote-ingress.js";
import {
  rotateHostedTester,
  rotationDiagnostic,
  rotationSettings,
} from "./rotate-hosted-tester.mjs";
import {
  provisioningDiagnostic,
  provisioningSettings,
  runHostedProvisioning,
} from "./hosted-synthetic-provisioning.mjs";

const database = "elfi_request_hosted_00000011c001";
function fixtureUrl(key, user) {
  const url = new URL(process.env[key]);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/" + database);
  assert.equal(url.username, user);
  assert.ok(url.port && !url.search && !url.hash);
  return url;
}
const runtime = fixtureUrl(
  "ELFI_PROVISIONING_FIXTURE_RUNTIME_URL",
  "elfi_synthetic_runtime",
);
const owner = fixtureUrl(
  "ELFI_PROVISIONING_FIXTURE_OWNER_URL",
  "fixture_migrator",
);
assert.equal(runtime.port, owner.port);
const admin = new pg.Client({ connectionString: owner.toString() });
await admin.connect();
const start = await admin.query(
  'SELECT (SELECT count(*) FROM "Principal")::int AS principals, (SELECT count(*) FROM "UserAccount")::int AS accounts, (SELECT count(*) FROM "GenerationCoordinator")::int AS coordinators',
);
assert.deepEqual(start.rows[0], {
  principals: 0,
  accounts: 0,
  coordinators: 0,
});
const makeClient = (url = runtime) =>
  new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url.toString(),
      max: 1,
      connectionTimeoutMillis: 5000,
    }),
  });
const client = makeClient();
const other = makeClient();
after(async () => {
  await Promise.all([client.$disconnect(), other.$disconnect(), admin.end()]);
});
const password = randomBytes(32).toString("base64url");
const run = (target, provision = false, mark = () => {}) =>
  runHostedProvisioning(target, { database, provision, password }, mark);
const empty = {
  status: "preflight",
  account: "empty",
  coordinator: "uninitialized",
  canProvision: true,
};
const pool = "ep-fixture-pooler.us-east-1.aws.neon.tech";
const safeValues = {
  ELFI_SYNTHETIC_SEED_URL: `postgresql://elfi_synthetic_runtime:fixture@${pool}/${database}?sslmode=verify-full`,
  ELFI_SYNTHETIC_CONFIRM_DATABASE: database,
  ELFI_SYNTHETIC_CONFIRM_HOST: pool,
  ELFI_SYNTHETIC_TESTER_PASSWORD: password,
};

test("configuration keeps verified TLS and exact targets, and preflight needs no tester password", () => {
  assert.equal(
    provisioningSettings(
      { ...safeValues, ELFI_SYNTHETIC_TESTER_PASSWORD: undefined },
      [],
    ).provision,
    false,
  );
  assert.equal(
    provisioningSettings(safeValues, ["--provision"]).provision,
    true,
  );
  for (const override of [
    { ELFI_SYNTHETIC_CONFIRM_DATABASE: "other" },
    { ELFI_SYNTHETIC_CONFIRM_HOST: "other.neon.tech" },
    { ELFI_SYNTHETIC_TESTER_PASSWORD: "incorrect-format" },
    { ELFI_SYNTHETIC_TESTER_PASSWORD: "A".repeat(42) + "B" },
    { ELFI_SYNTHETIC_SEED_URL: runtime.toString() },
    {
      ELFI_SYNTHETIC_SEED_URL: safeValues.ELFI_SYNTHETIC_SEED_URL.replace(
        "-pooler",
        "",
      ),
    },
    {
      ELFI_SYNTHETIC_SEED_URL:
        safeValues.ELFI_SYNTHETIC_SEED_URL + "&host=localhost",
    },
    {
      ELFI_SYNTHETIC_SEED_URL: safeValues.ELFI_SYNTHETIC_SEED_URL.replace(
        "verify-full",
        "require",
      ),
    },
    { SENSENOVA_API_KEY: "" },
    { NODE_TLS_REJECT_UNAUTHORIZED: "0" },
  ])
    assert.throws(() =>
      provisioningSettings({ ...safeValues, ...override }, ["--provision"]),
    );
  assert.throws(() => provisioningSettings(safeValues, ["--unknown"]));
  assert.throws(
    () =>
      provisioningSettings(
        { ...safeValues, ELFI_SYNTHETIC_TESTER_PASSWORD: "incomplete" },
        ["--provision"],
      ),
    (error) =>
      provisioningDiagnostic("configuration", error, 0).category ===
      "tester-password-format",
  );
});

test("diagnostic allowlist omits arbitrary database content and unknown codes", () => {
  const error = {
    code: "P2010",
    message: safeValues.ELFI_SYNTHETIC_SEED_URL,
    stack: password,
    meta: {
      code: "42501",
      message: password,
      driverAdapterError: { cause: { originalCode: "42501", password } },
    },
  };
  const report = provisioningDiagnostic("coordinator-claim", error, 20.1);
  assert.deepEqual(
    {
      stage: report.stage,
      category: report.category,
      prismaCode: report.prismaCode,
      sqlstate: report.sqlstate,
      elapsedMs: report.elapsedMs,
    },
    {
      stage: "coordinator-claim",
      category: "database-permission",
      prismaCode: "P2010",
      sqlstate: "42501",
      elapsedMs: 20,
    },
  );
  assert.ok(!JSON.stringify(report).includes(password));
  assert.equal(
    provisioningDiagnostic("connection", { code: "ENOTFOUND" }, 1)
      .driverCategory,
    "dns",
  );
  assert.equal(
    provisioningDiagnostic(password, { code: password }, 1).stage,
    "configuration",
  );
});

test("least-privilege preflight is read-only and migration ledger access remains denied", async () => {
  assert.deepEqual(await run(client), empty);
  assert.deepEqual(await run(client), empty);
  await assert.rejects(
    client.$queryRaw`SELECT count(*) FROM public."_prisma_migrations"`,
    (error) =>
      provisioningDiagnostic("application-schema", error, 0).sqlstate ===
      "42501",
  );
  const [scope] = await client.$queryRaw`
    SELECT has_schema_privilege('public', 'CREATE') AS create,
      has_table_privilege('public."Principal"', 'INSERT') AS insert
  `;
  assert.deepEqual(scope, { create: false, insert: true });
});

test("bad runtime credentials fail at the actual connection round trip", async () => {
  const wrong = new URL(runtime);
  wrong.password = "not-the-disposable-role-password";
  const rejected = makeClient(wrong);
  let stage;
  try {
    await assert.rejects(
      run(rejected, false, (value) => {
        stage = value;
      }),
      (error) => {
        const report = provisioningDiagnostic(stage, error, 0);
        return (
          report.stage === "connection" &&
          report.category === "database-authentication"
        );
      },
    );
  } finally {
    await rejected.$disconnect();
  }
});

test("missing seal or conflicting epoch fails closed without claiming the realm", async () => {
  let stage;
  const mark = (value) => {
    stage = value;
  };
  await admin.query(
    'ALTER TABLE "GenerationCoordinator" DISABLE TRIGGER "GenerationCoordinator_protect_request_realm"',
  );
  try {
    await assert.rejects(run(client, true, mark));
    assert.equal(stage, "application-schema");
  } finally {
    await admin.query(
      'ALTER TABLE "GenerationCoordinator" ENABLE TRIGGER "GenerationCoordinator_protect_request_realm"',
    );
  }
  const epoch = "00000000-0000-0000-0000-000000110001";
  await admin.query(
    'INSERT INTO "GenerationCoordinator" (realm,epoch) VALUES ($1,$2)',
    ["authenticated", epoch],
  );
  try {
    await assert.rejects(run(client, true, mark));
    assert.equal(stage, "coordinator-state");
    assert.equal(
      (await admin.query('SELECT epoch FROM "GenerationCoordinator"')).rows[0]
        .epoch,
      epoch,
    );
  } finally {
    await admin.query('DELETE FROM "GenerationCoordinator" WHERE epoch = $1', [
      epoch,
    ]);
  }
  assert.deepEqual(await run(client), empty);
});

test("an account constraint rolls back the principal and the fresh coordinator together", async () => {
  let stage;
  await admin.query(
    'ALTER TABLE "UserAccount" ADD CONSTRAINT fixture_deny_entitlement CHECK (NOT "generationEnabled")',
  );
  try {
    await assert.rejects(
      run(client, true, (value) => {
        stage = value;
      }),
      (error) => {
        const report = provisioningDiagnostic(stage, error, 0);
        return (
          report.stage === "account-insert" && report.category === "constraint"
        );
      },
    );
    assert.deepEqual(await run(client), empty);
  } finally {
    await admin.query(
      'ALTER TABLE "UserAccount" DROP CONSTRAINT fixture_deny_entitlement',
    );
  }
});

test("missing temporary INSERT privileges are reported before any writes", async () => {
  let stage;
  await admin.query(
    'REVOKE INSERT ON "UserAccount" FROM elfi_synthetic_runtime',
  );
  try {
    assert.deepEqual(await run(client), { ...empty, canProvision: false });
    await assert.rejects(
      run(client, true, (value) => {
        stage = value;
      }),
    );
    assert.equal(stage, "runtime-scope");
    assert.deepEqual(await run(client), { ...empty, canProvision: false });
  } finally {
    await admin.query(
      'GRANT INSERT ON "UserAccount" TO elfi_synthetic_runtime',
    );
  }
});

test("an interruption between the principal and account writes leaves the target empty", async () => {
  await assert.rejects(
    run(client, true, (stage) => {
      if (stage === "account-insert")
        throw new Error("Fixture interrupted before account write");
    }),
    { message: "Fixture interrupted before account write" },
  );
  assert.deepEqual(await run(client), empty);
});

test("concurrent attempts create one entitled tester and a sealed realm", async () => {
  const outcomes = await Promise.all([run(client, true), run(other, true)]);
  assert.deepEqual(outcomes.map(({ status }) => status).sort(), [
    "created",
    "existing",
  ]);
  const [{ passwordHash }] = (
    await admin.query('SELECT "passwordHash" FROM "UserAccount"')
  ).rows;
  assert.ok(await new PasswordHasher().verify(passwordHash, password));
  assert.deepEqual(await run(client), {
    status: "preflight",
    account: "existing",
    coordinator: "sealed",
    canProvision: true,
  });
  await assert.rejects(admin.query('DELETE FROM "GenerationCoordinator"'), {
    code: "P0001",
  });
});

test("a lost commit acknowledgement is resolved by preflight, with no replay or duplicate", async () => {
  await admin.query('DELETE FROM "UserAccount"');
  await admin.query('DELETE FROM "Principal"');
  let transactions = 0;
  const lostAcknowledgement = {
    $queryRaw: other.$queryRaw.bind(other),
    async $transaction(change) {
      const result = await other.$transaction(change);
      if (++transactions === 2)
        throw Object.assign(new Error("Fixture lost commit acknowledgement"), {
          code: "ECONNRESET",
        });
      return result;
    },
  };
  let stage;
  await assert.rejects(
    run(lostAcknowledgement, true, (value) => {
      stage = value;
    }),
  );
  assert.equal(stage, "transaction-commit");
  assert.equal(transactions, 2);
  assert.equal((await run(client)).account, "existing");
  await admin.query(
    'REVOKE INSERT ON "Principal", "UserAccount" FROM elfi_synthetic_runtime',
  );
  assert.deepEqual(await run(client, true), { status: "existing" });
  assert.equal((await run(client)).canProvision, false);
});

const tester = "tester@elfi.invalid";
const nextPassword = randomBytes(32).toString("base64url");
const rotate = (password, mark = () => {}) =>
  rotateHostedTester(client, { database, password }, mark);

test("rotation command guards the exact pooled target, account and explicit confirmation", () => {
  const input = {
    url: safeValues.ELFI_SYNTHETIC_SEED_URL,
    database,
    host: pool,
    account: tester,
    password: nextPassword,
    confirmation: database + " " + tester,
  };
  assert.equal(rotationSettings(input, [], {}).password, undefined);
  assert.equal(
    rotationSettings({ ...input, confirmation: undefined }, ["--reconcile"], {})
      .reconcile,
    true,
  );
  assert.throws(() =>
    rotationSettings({ ...input, password: undefined }, ["--reconcile"], {}),
  );
  assert.ok(
    rotationSettings(input, ["--rotate"], {}).password === nextPassword,
  );
  for (const invalid of [
    { account: "another@elfi.invalid" },
    { database: "elfi_dev" },
    { host: "different.neon.tech" },
    { confirmation: database },
    { url: runtime.toString() },
    { url: input.url.replace("verify-full", "require") },
    { url: input.url.replace("elfi_synthetic_runtime", "fixture_migrator") },
    { password: "A".repeat(42) + "B" },
  ])
    assert.throws(() =>
      rotationSettings({ ...input, ...invalid }, ["--rotate"], {}),
    );
  assert.throws(() =>
    rotationSettings(input, ["--rotate"], {
      NODE_TLS_REJECT_UNAUTHORIZED: "0",
    }),
  );
  assert.throws(() => rotationSettings(input, [], { SENSENOVA_API_KEY: "" }));
  const report = rotationDiagnostic(
    "session-revocation",
    {
      message: nextPassword,
      stack: input.url,
      code: "P2010",
      meta: { code: "42501" },
    },
    10,
  );
  assert.deepEqual(report, {
    status: "failed",
    stage: "session-revocation",
    prismaCode: "P2010",
    sqlstate: "42501",
    elapsedMs: 10,
  });
});

test("reproduces acquisition P2028 without entering the callback and primes the connection outside the transaction", async () => {
  const pool = new pg.Pool({
    connectionString: runtime.toString(),
    max: 1,
    connectionTimeoutMillis: 5000,
  });
  const bounded = new PrismaClient({ adapter: new PrismaPg(pool) });
  let entered = false;
  try {
    const held = await pool.connect();
    try {
      await assert.rejects(
        bounded.$transaction(async () => {
          entered = true;
        }),
        (error) => {
          const diagnostic = rotationDiagnostic("snapshot-start", error, 0);
          return (
            diagnostic.prismaCode === "P2028" &&
            diagnostic.transactionReason === "acquisition-timeout"
          );
        },
      );
      assert.equal(entered, false);
    } finally {
      held.release();
    }
    await bounded.$queryRaw`SELECT 1`;

    const heldAgain = await pool.connect();
    const releaseForProbe = delay(2300).then(() => heldAgain.release());
    try {
      const stages = [];
      const result = await rotateHostedTester(bounded, { database }, (stage) =>
        stages.push(stage),
      );
      assert.equal(result.status, "preflight");
      assert.deepEqual(stages.slice(0, 3), [
        "connection-probe",
        "snapshot-start",
        "snapshot-read-only",
      ]);
    } finally {
      await releaseForProbe;
    }

    await assert.rejects(
      bounded.$transaction(
        async (tx) => {
          await delay(220);
          await tx.$queryRaw`SELECT 1`;
        },
        { timeout: 100 },
      ),
      (error) =>
        rotationDiagnostic("database-identity", error, 0).transactionReason ===
        "lifetime-expired",
    );
  } finally {
    await bounded.$disconnect();
    await pool.end();
  }
});

test("read-only recovery preflight reports effective login grants without restoring provisioning rights", async () => {
  assert.deepEqual(await rotate(), {
    status: "preflight",
    coordinator: "sealed",
    account: "expected",
    canRotate: true,
    loginPrivileges: true,
    missingLoginPrivileges: [],
  });
  await assert.rejects(
    rotateHostedTester(
      client,
      {
        database: "not-the-fixture",
        password: nextPassword,
      },
      () => {},
    ),
    { message: "Unexpected synthetic database identity" },
  );
  await admin.query(
    'REVOKE INSERT ON "AuthSession" FROM elfi_synthetic_runtime',
  );
  try {
    const snapshot = await rotate();
    assert.equal(snapshot.loginPrivileges, false);
    assert.deepEqual(snapshot.missingLoginPrivileges, [
      'public."AuthSession":INSERT',
    ]);
    await assert.rejects(rotate(nextPassword), {
      message: "Expected synthetic role grants unavailable",
    });
  } finally {
    await admin.query(
      'GRANT INSERT ON "AuthSession" TO elfi_synthetic_runtime',
    );
  }
  await assert.rejects(
    client.$queryRaw`SELECT 1 FROM "_prisma_migrations"`,
    (error) =>
      provisioningDiagnostic("application-schema", error, 0).sqlstate ===
      "42501",
  );
});

test("restricted remote login recovers from induced contention and rotation revokes sessions atomically", async (t) => {
  const repository = new PrismaAuthRepository(client);
  const hasher = new PasswordHasher();
  const executor = new RequestScopedGeneration(
    client,
    authGenerationPolicy({}).limits,
    5,
    0,
    database,
  );
  await executor.start();
  const auth = new Authentication(
    repository,
    hasher,
    await hasher.hash(randomBytes(32).toString("base64url")),
    () => {},
    new PrismaAuthThrottle(client),
  );
  const app = await NestFactory.create(
    {
      module: class AuthRotationFixture {},
      controllers: [AuthenticatedController],
      providers: [
        {
          provide: authenticatedServices,
          useValue: {
            auth,
            executor,
            secure: true,
            registration: false,
          },
        },
      ],
    },
    { logger: false },
  );
  const origin = "https://fixture.example.invalid";
  const relay = randomBytes(32).toString("base64url");
  app.use((request, response, next) => {
    request.requestId = randomUUID();
    response.setHeader("X-Request-Id", request.requestId);
    next();
  });
  app.use("/v1", remoteIngress(Buffer.from(relay)), authBoundary(origin));
  app.useGlobalFilters(new ErrorFilter());
  await app.listen(0, "127.0.0.1");
  t.after(async () => {
    await app.close();
    await executor.close();
  });
  const base = await app.getUrl();
  const headers = {
    "x-elfi-relay": relay,
    "x-elfi-client-ip": "unknown",
    origin,
    "x-elfi-request": "1",
    "content-type": "application/json",
  };
  const login = (credential, email = tester, extra = {}) =>
    fetch(base + "/v1/auth/login", {
      method: "POST",
      headers: { ...headers, ...extra },
      body: JSON.stringify({ email, password: credential }),
    });
  const session = (cookie) =>
    fetch(base + "/v1/auth/session", { headers: { ...headers, cookie } });
  assert.equal(
    (await login(password, tester, { "x-elfi-relay": "invalid" })).status,
    403,
  );
  assert.equal(
    (
      await fetch(base + "/v1/auth/register", {
        method: "POST",
        headers,
        body: JSON.stringify({ email: tester, password }),
      })
    ).status,
    404,
  );

  const stderr = t.mock.method(process.stderr, "write", () => true);
  await admin.query("BEGIN");
  try {
    await admin.query("SELECT pg_advisory_xact_lock($1::int, $2::int)", [
      1_163_282_516,
      tokenDigest("login-ip:unknown").readUInt8(0) % 128,
    ]);
    const unavailable = await login(password);
    assert.equal(unavailable.status, 503);
    const { error } = await unavailable.json();
    assert.equal(error.code, "AUTH_UNAVAILABLE");
    assert.equal(error.requestId, unavailable.headers.get("x-request-id"));
    const [call] = stderr.mock.calls;
    const event = JSON.parse(call.arguments[0]);
    assert.deepEqual(Object.keys(event).sort(), [
      "category",
      "elapsedMs",
      "event",
      "prismaCode",
      "requestId",
      "sqlstate",
      "stage",
    ]);
    assert.equal(event.requestId, error.requestId);
    assert.equal(event.stage, "peer-throttle");
    assert.equal(event.sqlstate, "55P03");
  } finally {
    stderr.mock.restore();
    await admin.query("ROLLBACK");
  }
  const wrong = await login(nextPassword);
  const unknown = await login(nextPassword, "missing@elfi.invalid");
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  const withoutId = async (response) => {
    const { error } = await response.json();
    return { code: error.code, message: error.message };
  };
  assert.deepEqual(await withoutId(wrong), await withoutId(unknown));

  const signIn = async (secret) => {
    const response = await login(secret);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.generationAvailable, true);
    const cookie = response.headers.get("set-cookie");
    assert.ok(
      /^__Host-elfi_session=/.test(cookie) && !cookie.includes("Domain="),
    );
    for (const attribute of ["Path=/", "HttpOnly", "SameSite=Lax", "Secure"])
      assert.ok(cookie.includes(attribute));
    return cookie.split(";")[0];
  };
  const existing = await Promise.all([signIn(password), signIn(password)]);
  const reconcile = (candidate) =>
    rotateHostedTester(
      client,
      { database, password: candidate, reconcile: true },
      () => {},
    );
  assert.deepEqual(await reconcile(nextPassword), {
    status: "reconciled",
    credentialMatches: false,
    unrevokedSessions: 2,
  });
  assert.equal((await session(existing[0])).status, 200);
  const [{ principalId }] = (
    await admin.query('SELECT "principalId" FROM "UserAccount"')
  ).rows;
  const conversationId = randomUUID();
  await admin.query(
    'INSERT INTO "Conversation" (id, "ownerId", title) VALUES ($1, $2, $3)',
    [conversationId, principalId, "Fixture history"],
  );
  await admin.query(
    'INSERT INTO "Message" (id, "conversationId", sequence, role, content) VALUES ($1, $2, 1, $3, $4)',
    [randomUUID(), conversationId, "USER", "Fixture message"],
  );
  await admin.query(
    'INSERT INTO "DeletedGenerationAdmission" ("ownerId", "idempotencyKey", "requestHash", "acceptedAt", "totalTokens") VALUES ($1, $2, $3, statement_timestamp(), 30)',
    [principalId, "fixture-admission", "0".repeat(64)],
  );
  const state = async () =>
    (
      await admin.query(`
    SELECT id, "principalId", "generationEnabled",
      (SELECT count(*)::int FROM "UserAccount") AS accounts,
      (SELECT count(*)::int FROM "Principal") AS principals,
      (SELECT epoch FROM "GenerationCoordinator" WHERE realm = 'authenticated') AS epoch,
      (SELECT md5(row_to_json(c)::text) FROM "Conversation" AS c) AS conversation,
      (SELECT md5(row_to_json(m)::text) FROM "Message" AS m) AS message,
      (SELECT md5(row_to_json(a)::text) FROM "DeletedGenerationAdmission" AS a) AS admission
    FROM "UserAccount"
  `)
    ).rows[0];
  const before = await state();
  await admin.query(
    'ALTER TABLE "AuthSession" ADD CONSTRAINT fixture_deny_revoke CHECK ("revokedAt" IS NULL) NOT VALID',
  );
  try {
    await assert.rejects(
      rotate(nextPassword),
      (error) =>
        rotationDiagnostic("session-revocation", error, 0).sqlstate === "23514",
    );
    assert.equal((await session(existing[0])).status, 200);
    assert.equal((await login(nextPassword)).status, 401);
  } finally {
    await admin.query(
      'ALTER TABLE "AuthSession" DROP CONSTRAINT fixture_deny_revoke',
    );
  }
  const stale = await repository.findAccount(tester);
  assert.deepEqual(await rotate(nextPassword), {
    status: "rotated",
    sessionsRevoked: 2,
  });
  assert.deepEqual(await reconcile(nextPassword), {
    status: "reconciled",
    credentialMatches: true,
    unrevokedSessions: 0,
  });
  assert.equal(
    await repository.issue({ account: stale, digest: randomBytes(32) }),
    null,
  );
  for (const cookie of existing)
    assert.equal((await session(cookie)).status, 401);
  assert.equal((await login(password)).status, 401);
  const current = await signIn(nextPassword);
  assert.equal((await session(current)).status, 200);
  assert.deepEqual(await state(), before);
  assert.equal((await run(client)).canProvision, false);
  for (let attempt = 0; attempt < 9; attempt++)
    assert.equal((await login(password, "missing@elfi.invalid")).status, 401);
  assert.equal((await login(password, "missing@elfi.invalid")).status, 429);
});
