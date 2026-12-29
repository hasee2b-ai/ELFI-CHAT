import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/index.js";
import { parseEnvironment } from "../dist/config/environment.js";
import { executionMode } from "../dist/modules/auth/infrastructure/execution-mode.js";
import { RequestExecutionStore } from "../dist/modules/auth/infrastructure/request-execution-store.js";

const [action, runId] = process.argv.slice(2);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
let client;
try {
  const environment = parseEnvironment(process.env);
  if (
    executionMode(environment, process.env, false) !== "request-scoped" ||
    !["inspect", "acknowledge-exited"].includes(action) ||
    !uuid.test(runId)
  ) {
    throw new Error(
      "Operator access is limited to a run in the isolated synthetic environment",
    );
  }
  client = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: environment.databaseUrl,
      max: 1,
      connectionTimeoutMillis: 1_500,
      statement_timeout: 2_500,
    }),
  });
  const store = new RequestExecutionStore(client);
  await store.initialize();
  await store.reconcile();
  const outcome =
    action === "acknowledge-exited"
      ? await store.recoverSynthetic(runId)
      : "inspected";
  console.log(
    JSON.stringify(
      { outcome, execution: await store.inspect(runId) },
      (_, value) => (typeof value === "bigint" ? String(value) : value),
    ),
  );
  if (outcome === "unavailable") process.exitCode = 1;
} catch {
  console.error("Synthetic execution inspection or recovery is unavailable.");
  process.exitCode = 1;
} finally {
  await client?.$disconnect();
}
