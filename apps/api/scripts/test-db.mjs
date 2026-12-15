import { randomBytes } from "node:crypto";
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
const name = `elfi_phase06_test_${randomBytes(6).toString("hex")}`;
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
  const vitest = spawnSync(
    process.execPath,
    [
      resolve(rootDirectory, "node_modules/vitest/vitest.mjs"),
      "run",
      "apps/api/src/modules/conversations",
      "--testTimeout=15000",
    ],
    { cwd: rootDirectory, env: environment, stdio: "inherit" },
  );
  passed = vitest.status === 0;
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
