import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { config as loadEnv } from "dotenv";
import pg from "pg";

const apiDirectory = resolve(fileURLToPath(new URL("..", import.meta.url)));
const rootDirectory = resolve(apiDirectory, "../..");
loadEnv({ path: resolve(apiDirectory, ".env"), quiet: true });
const source = process.env.DATABASE_URL;
if (!source)
  throw new Error("DATABASE_URL is required for isolated database tests");
const admin = new URL(source);
if (
  !["localhost", "127.0.0.1"].includes(admin.hostname) ||
  !["postgres:", "postgresql:"].includes(admin.protocol)
)
  throw new Error("Database tests require a loopback PostgreSQL server");
const requestUpgrade = process.argv.includes("--request-upgrade");
const uploadUpgrade = process.argv.includes("--upload-upgrade");
const uploadProfile = uploadUpgrade || process.argv.includes("--upload");
const requestScoped =
  uploadProfile || requestUpgrade || process.argv.includes("--request-scoped");
const persistentBaseline = process.argv.includes("--persistent-baseline");
const name = `${requestScoped ? "elfi_request_test_" : "elfi_phase07_test_"}${randomBytes(6).toString("hex")}`;
const testUrl = new URL(source);
testUrl.pathname = `/${name}`;
const client = new pg.Client({
  connectionString: source,
  connectionTimeoutMillis: 2_000,
});
await client.connect();
let created = false;
let passed = false;
try {
  await client.query(`CREATE DATABASE "${name}"`);
  created = true;
  const environment = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) =>
          !requestScoped ||
          (!/^SENSENOVA_/i.test(key) &&
            !/^ELFI_(?:AUTH|RELAY)_/i.test(key) &&
            key !== "NEXT_PUBLIC_ELFI_LOCAL_INFERENCE"),
      ),
    ),
    DATABASE_URL: testUrl.toString(),
    TEST_DATABASE_URL: testUrl.toString(),
    NODE_ENV: "test",
  };
  const upgrade = process.argv.includes("--upgrade");
  const phase08Upgrade =
    requestUpgrade ||
    uploadUpgrade ||
    persistentBaseline ||
    process.argv.includes("--upgrade-phase08");
  const modelsUpgrade =
    process.argv.includes("--upgrade-models") || phase08Upgrade;
  const imagesUpgrade =
    process.argv.includes("--upgrade-images") || modelsUpgrade;
  const interactionsUpgrade =
    process.argv.includes("--upgrade-interactions") || imagesUpgrade;
  const managementUpgrade =
    process.argv.includes("--upgrade-management") || interactionsUpgrade;
  const baseline =
    upgrade || managementUpgrade
      ? await seedBaseline(
          testUrl.toString(),
          environment,
          managementUpgrade,
          interactionsUpgrade,
          imagesUpgrade,
          modelsUpgrade,
          phase08Upgrade,
          requestUpgrade || persistentBaseline || uploadUpgrade,
          uploadUpgrade,
        )
      : undefined;
  if (!persistentBaseline) {
    const prisma = spawnSync(
      process.execPath,
      [
        resolve(apiDirectory, "node_modules/prisma/build/index.js"),
        "migrate",
        "deploy",
      ],
      { cwd: apiDirectory, env: environment, stdio: "inherit" },
    );
    if (prisma.status !== 0)
      throw new Error("Isolated Prisma migration failed");
  }
  if (baseline) await verifyBaseline(testUrl.toString(), baseline);
  if (requestScoped) {
    const build = spawnSync(
      process.execPath,
      [
        resolve(rootDirectory, "node_modules/typescript/bin/tsc"),
        "-p",
        "tsconfig.build.json",
      ],
      { cwd: apiDirectory, env: environment, stdio: "inherit" },
    );
    if (build.status !== 0) throw new Error("Isolated API build failed");
    const copy = spawnSync(
      process.execPath,
      [resolve(apiDirectory, "scripts/copy-prisma-client.mjs")],
      { cwd: apiDirectory, env: environment, stdio: "inherit" },
    );
    if (copy.status !== 0)
      throw new Error("Isolated Prisma client copy failed");
  }
  const browser = process.argv.includes("--auth-browser");
  const qaBrowser = process.argv.includes("--phase10-browser");
  const qaDrills = process.argv.includes("--phase10-drills");
  const benchmark = process.argv.includes("--phase09-baseline");
  const readiness = process.argv.includes("--phase09-readiness");
  const verification = spawnSync(
    process.execPath,
    uploadProfile
      ? [
          "--test",
          "--test-timeout=150000",
          resolve(apiDirectory, "scripts/check-remote-relay.mjs"),
        ]
      : requestScoped
        ? [
            "--test",
            resolve(apiDirectory, "scripts/check-request-execution.mjs"),
          ]
        : browser || qaBrowser
          ? [
              resolve(rootDirectory, "node_modules/@playwright/test/cli.js"),
              "test",
              "-c",
              qaBrowser
                ? "playwright.qa.config.ts"
                : "playwright.auth.config.ts",
            ]
          : qaDrills
            ? [resolve(apiDirectory, "scripts/check-phase10-release.mjs")]
            : benchmark
              ? [resolve(apiDirectory, "scripts/measure-phase09.mjs")]
              : readiness
                ? [resolve(apiDirectory, "scripts/check-phase09-readiness.mjs")]
                : [
                    resolve(rootDirectory, "node_modules/vitest/vitest.mjs"),
                    "run",
                    ...(persistentBaseline
                      ? []
                      : ["apps/api/src/modules/conversations"]),
                    "apps/api/src/modules/auth",
                    "--testTimeout=15000",
                  ],
    { cwd: rootDirectory, env: environment, stdio: "inherit" },
  );
  passed = verification.status === 0;
} finally {
  if (created) {
    await client.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
      [name],
    );
    await client.query(`DROP DATABASE "${name}"`);
  }
  await client.end();
}
if (!passed) process.exitCode = 1;

async function seedBaseline(
  url,
  env,
  managementUpgrade,
  interactionsUpgrade,
  imagesUpgrade,
  modelsUpgrade,
  phase08Upgrade,
  requestUpgrade,
  uploadUpgrade,
) {
  const fixture = new pg.Client({ connectionString: url });
  const migrationNames = [
    "20261214072356_phase06_persistence",
    "20261215000000_generation_reasoning_effort",
    ...(managementUpgrade
      ? [
          "20261216000100_authenticated_principal",
          "20261216000200_accounts_sessions_coordinator",
        ]
      : []),
  ];
  if (interactionsUpgrade)
    migrationNames.push("20261217000100_conversation_management");
  if (imagesUpgrade)
    migrationNames.push("20261217000200_conversation_interactions");
  if (modelsUpgrade) migrationNames.push("20261218000100_image_attachments");
  if (phase08Upgrade)
    migrationNames.push("20261218000200_model_preferences_and_attribution");
  if (requestUpgrade) migrationNames.push("20261221000100_auth_throttle");
  if (uploadUpgrade) migrationNames.push("20261228000000_request_execution");
  await fixture.connect();
  try {
    for (const migration of migrationNames) {
      await fixture.query(
        readFileSync(
          resolve(
            apiDirectory,
            "prisma/migrations",
            migration,
            "migration.sql",
          ),
          "utf8",
        ),
      );
      const resolved = spawnSync(
        process.execPath,
        [
          resolve(apiDirectory, "node_modules/prisma/build/index.js"),
          "migrate",
          "resolve",
          "--applied",
          migration,
        ],
        { cwd: apiDirectory, env, stdio: "inherit" },
      );
      if (resolved.status !== 0)
        throw new Error("Baseline migration registration failed");
    }
    const [owner, conversation, user, assistant, run] = Array.from(
      { length: 5 },
      () => randomUUID(),
    );
    await fixture.query(
      'INSERT INTO "Principal" ("id","kind") VALUES ($1,$2)',
      [owner, "LOCAL_DEVELOPMENT"],
    );
    await fixture.query(
      'INSERT INTO "Conversation" ("id","ownerId","title","nextMessageSequence") VALUES ($1,$2,$3,3)',
      [conversation, owner, "Baseline conversation"],
    );
    await fixture.query(
      'INSERT INTO "Message" ("id","conversationId","sequence","role","content") VALUES ($1,$3,1,$4,$5),($2,$3,2,$6,$7)',
      [
        user,
        assistant,
        conversation,
        "USER",
        "Baseline question",
        "ASSISTANT",
        "Baseline answer",
      ],
    );
    await fixture.query(
      'INSERT INTO "GenerationRun" ("id","ownerId","conversationId","userMessageId","assistantMessageId","modelId","idempotencyKey","requestHash","reasoningEffort") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [
        run,
        owner,
        conversation,
        user,
        assistant,
        "fixture",
        "upgrade-fixture",
        "1".repeat(64),
        "medium",
      ],
    );
    if (!managementUpgrade) return { run };
    const principal = randomUUID();
    const account = randomUUID();
    const session = randomUUID();
    await fixture.query('INSERT INTO "Principal" (id,kind) VALUES ($1,$2)', [
      principal,
      "AUTHENTICATED_USER",
    ]);
    await fixture.query(
      'INSERT INTO "UserAccount" (id,"principalId","emailNormalized","passwordHash") VALUES ($1,$2,$3,$4)',
      [account, principal, "upgrade@example.test", "unused fixture"],
    );
    await fixture.query(
      'INSERT INTO "AuthSession" (id,"userId","tokenHash","idleExpiresAt","absoluteExpiresAt") VALUES ($1,$2,$3,now()+make_interval(mins=>30),now()+make_interval(hours=>12))',
      [session, account, randomBytes(32)],
    );
    if (interactionsUpgrade) {
      await fixture.query(
        'UPDATE "Conversation" SET "pinnedAt" = NOW() WHERE id=$1',
        [conversation],
      );
      await fixture.query(
        'INSERT INTO "DeletedGenerationAdmission" ("ownerId","idempotencyKey","requestHash","acceptedAt","totalTokens") VALUES ($1,$2,$3,now()-make_interval(days=>2),9)',
        [principal, "upgrade-archived", "2".repeat(64)],
      );
    }
    const image = modelsUpgrade ? randomUUID() : undefined;
    if (image) {
      await fixture.query(
        'INSERT INTO "ImageAttachment" ("id","ownerId","mediaType","filename","width","height","size","digest","bytes") VALUES ($1,$2,$3,$4,1,1,1,$5,$6)',
        [
          image,
          owner,
          "image/png",
          "baseline.png",
          "a".repeat(64),
          Buffer.of(1),
        ],
      );
      await fixture.query(
        'INSERT INTO "MessageImage" ("messageId","conversationId","ownerId","attachmentId","position") VALUES ($1,$2,$3,$4,0)',
        [user, conversation, owner, image],
      );
    }
    if (phase08Upgrade) {
      await fixture.query(
        'UPDATE "UserAccount" SET "preferredModelId" = $1 WHERE id = $2',
        ["sensenova-6.9-flash", account],
      );
      await fixture.query(
        'UPDATE "GenerationRun" SET "modelId" = $1, "outputTokens" = 10, "reasoningTokens" = 3 WHERE id = $2',
        ["sensenova-6.8-flash-lite", run],
      );
      await fixture.query(
        'UPDATE "DeletedGenerationAdmission" SET "modelId" = $1 WHERE "ownerId" = $2',
        ["sensenova-6.9-flash", principal],
      );
    }
    return {
      image,
      run,
      conversation,
      principal,
      account,
      session,
      interactionsUpgrade,
      phase08Upgrade,
    };
  } finally {
    await fixture.end();
  }
}

async function verifyBaseline(url, baseline) {
  const fixture = new pg.Client({ connectionString: url });
  await fixture.connect();
  try {
    if (baseline.phase08Upgrade) {
      const preserved = await fixture.query(
        `
        SELECT a."preferredModelId", r."modelId", r."reasoningTokens",
          d."modelId" AS "archivedModel",
          (SELECT count(*)::int FROM "AuthThrottleBucket") AS buckets
        FROM "UserAccount" a
        JOIN "DeletedGenerationAdmission" d ON d."ownerId" = a."principalId"
        CROSS JOIN "GenerationRun" r
        WHERE a.id = $1 AND r.id = $2
      `,
        [baseline.account, baseline.run],
      );
      const [row] = preserved.rows;
      if (
        !row ||
        row.preferredModelId !== "sensenova-6.9-flash" ||
        row.modelId !== "sensenova-6.8-flash-lite" ||
        row.reasoningTokens !== 3 ||
        row.archivedModel !== "sensenova-6.9-flash" ||
        row.buckets !== 0
      )
        throw new Error(
          "Phase 08 model and accounting preservation check failed",
        );
      console.log(
        "Phase 08 preferences, model attribution and reported usage preserved.",
      );
    }
    const result = await fixture.query(
      `
      SELECT p.kind, r."reasoningEffort" AS effort, a.content,
        to_regclass('"GenerationRun_one_active_per_conversation_idx"') IS NOT NULL AS "activeIndex"
      FROM "GenerationRun" r JOIN "Principal" p ON p.id = r."ownerId"
        JOIN "Message" a ON a.id = r."assistantMessageId" WHERE r.id = $1
    `,
      [baseline.run],
    );
    const row = result.rows[0];
    if (
      !row ||
      row.kind !== "LOCAL_DEVELOPMENT" ||
      row.effort !== "medium" ||
      row.content !== "Baseline answer" ||
      !row.activeIndex
    )
      throw new Error(
        "Baseline-authentication migration preservation check failed",
      );
    console.log(
      "Baseline conversation, message, ownership, reasoning effort and active-run index preserved.",
    );
    if (baseline.image) {
      const { rows } = await fixture.query(
        'SELECT position, octet_length(a.bytes) AS size FROM "MessageImage" m JOIN "ImageAttachment" a ON a.id=m."attachmentId" WHERE a.id=$1',
        [baseline.image],
      );
      if (rows.length !== 1 || rows[0].position !== 0 || rows[0].size !== 1)
        throw new Error("Baseline image association changed");
      console.log("Baseline image and ordered reference preserved.");
    }
    if (baseline.session) {
      const { rows } = await fixture.query(
        'SELECT c."pinnedAt", u."principalId", u."generationEnabled", octet_length(s."tokenHash") AS "tokenBytes" FROM "Conversation" c CROSS JOIN "AuthSession" s JOIN "UserAccount" u ON u.id = s."userId" WHERE c.id = $1 AND s.id = $2 AND u.id = $3',
        [baseline.conversation, baseline.session, baseline.account],
      );
      if (
        rows.length !== 1 ||
        Boolean(rows[0].pinnedAt) !== Boolean(baseline.interactionsUpgrade) ||
        rows[0].principalId !== baseline.principal ||
        rows[0].generationEnabled ||
        rows[0].tokenBytes !== 32
      )
        throw new Error(
          "Phase 07 account or session changed during management upgrade",
        );
      console.log(
        "Account, session, entitlement and expected pin state preserved.",
      );
      if (baseline.interactionsUpgrade) {
        const {
          rows: [preserved],
        } = await fixture.query(
          'SELECT (SELECT "totalTokens" FROM "DeletedGenerationAdmission" WHERE "ownerId"=$1 AND "idempotencyKey"=$2) AS usage, (SELECT count(*)::int FROM "Message" WHERE "conversationId"=$3 AND NOT "inherited" AND "inheritedReasoningEffort" IS NULL) AS messages',
          [baseline.principal, "upgrade-archived", baseline.conversation],
        );
        if (preserved.usage !== 9 || preserved.messages !== 2)
          throw new Error(
            "Pre-interactions accounting or message history changed",
          );
        console.log(
          "Archived admission and original message provenance preserved.",
        );
      }
    }
  } finally {
    await fixture.end();
  }
}
