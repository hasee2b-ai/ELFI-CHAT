import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { PrismaClient } from "../dist/generated/prisma/index.js";
import { PasswordHasher } from "../dist/modules/auth/infrastructure/password-hasher.js";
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
