import { once } from "node:events";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/index.js";
import { bootstrap } from "../dist/bootstrap.js";
import { parseEnvironment } from "../dist/config/environment.js";
import { executionMode } from "../dist/modules/auth/infrastructure/execution-mode.js";
import { RequestScopedGeneration } from "../dist/modules/auth/infrastructure/request-scoped-generation.js";
import { syntheticDailyLimit } from "../dist/modules/auth/infrastructure/request-execution-fixture.js";
import { RequestExecutionStore } from "../dist/modules/auth/infrastructure/request-execution-store.js";
import { localGenerationLimits } from "../dist/modules/generation/application/local-resource-policy.js";

const environment = parseEnvironment(process.env);
if (
  executionMode(environment, process.env, false) !== "request-scoped" ||
  !process.send
)
  throw new Error("Blocked non-fixture worker startup");
const [action, accountId, sessionId, key] = process.argv.slice(2);
if (action === "serve") {
  const app = await bootstrap();
  process.send({ ready: true });
  await once(process, "disconnect");
  await app.close();
} else if (action === "reserve" || action === "grant") {
  const client = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: environment.databaseUrl,
      max: 1,
    }),
  });
  try {
    const account = await client.userAccount.findUniqueOrThrow({
      where: { id: accountId },
    });
    const session = await client.authSession.findUniqueOrThrow({
      where: { id: sessionId, userId: accountId },
    });
    const identity = {
      id: sessionId,
      principalId: account.principalId,
      email: account.emailNormalized,
      generationEnabled: account.generationEnabled,
      idleExpiresAt: session.idleExpiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    };
    const executor = new RequestScopedGeneration(
      client,
      localGenerationLimits,
      syntheticDailyLimit(process.env),
      0,
    );
    await executor.start();
    const { session: run } = await executor.begin(
      { modelId: "sensenova-6.8-flash-lite", text: "Interrupted fixture" },
      identity,
      key,
    );
    process.send({ runId: run.runId });
    if (action === "grant") {
      const row = await client.requestExecution.findUniqueOrThrow({
        where: { runId: run.runId },
      });
      await new RequestExecutionStore(client).grantDispatch({
        ...identity,
        invocationId: row.invocationId,
        runId: row.runId,
        fence: row.fence,
      });
      // No outcome is returned to the caller. The test observes the committed grant then kills the process.
    }
    await once(process, "disconnect");
  } finally {
    await client.$disconnect();
  }
} else {
  throw new Error("Unknown fixture worker role");
}
