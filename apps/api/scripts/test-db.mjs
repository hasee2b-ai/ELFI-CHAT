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
const name = `elfi_phase07_test_${randomBytes(6).toString("hex")}`;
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
    ...process.env,
    DATABASE_URL: testUrl.toString(),
    TEST_DATABASE_URL: testUrl.toString(),
    NODE_ENV: "test",
  };
  const upgrade = process.argv.includes("--upgrade");
  const baseline = upgrade
    ? await seedBaseline(testUrl.toString(), environment)
    : undefined;
  const prisma = spawnSync(
    process.execPath,
    [
      resolve(apiDirectory, "node_modules/prisma/build/index.js"),
      "migrate",
      "deploy",
    ],
    { cwd: apiDirectory, env: environment, stdio: "inherit" },
  );
  if (prisma.status !== 0) throw new Error("Isolated Prisma migration failed");
  if (baseline) await verifyBaseline(testUrl.toString(), baseline);
  const browser = process.argv.includes("--auth-browser");
  const verification = spawnSync(
    process.execPath,
    browser
      ? [
          resolve(rootDirectory, "node_modules/@playwright/test/cli.js"),
          "test",
          "-c",
          "playwright.auth.config.ts",
        ]
      : [
          resolve(rootDirectory, "node_modules/vitest/vitest.mjs"),
          "run",
          "apps/api/src/modules/conversations",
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

async function seedBaseline(url, env) {
  const fixture = new pg.Client({ connectionString: url });
  const migrationNames = [
    "20261214072356_phase06_persistence",
    "20261215000000_generation_reasoning_effort",
  ];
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
    return run;
  } finally {
    await fixture.end();
  }
}

async function verifyBaseline(url, runId) {
  const fixture = new pg.Client({ connectionString: url });
  await fixture.connect();
  try {
    const result = await fixture.query(
      `
      SELECT p.kind, r."reasoningEffort" AS effort, a.content,
        to_regclass('"GenerationRun_one_active_per_conversation_idx"') IS NOT NULL AS "activeIndex"
      FROM "GenerationRun" r JOIN "Principal" p ON p.id = r."ownerId"
        JOIN "Message" a ON a.id = r."assistantMessageId" WHERE r.id = $1
    `,
      [runId],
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
  } finally {
    await fixture.end();
  }
}
