import { config as loadEnv } from "dotenv";
import { GenerationEngine } from "./modules/generation/application/generation-engine.js";
import {
  localGenerationLimits as limits,
  localReasoningDeadlines,
} from "./modules/generation/application/local-resource-policy.js";
import { LocalAdmission } from "./modules/generation/infrastructure/local-admission.js";
import { parseLocalInferenceConfig } from "./modules/generation/infrastructure/local-config.js";
import { createSenseNovaCatalog } from "./modules/generation/infrastructure/sensenova-catalog.js";
import { SenseNovaAdapter } from "./modules/generation/infrastructure/sensenova-adapter.js";
import { createLocalInferenceServer } from "./modules/generation/presentation/local-server.js";
import { PrismaConversationRepository } from "./modules/conversations/infrastructure/prisma-conversation-repository.js";
import { PrincipalLease } from "./modules/conversations/infrastructure/principal-lease.js";
import { PersistentGeneration } from "./modules/conversations/application/persistent-generation.js";

const fileEnvironment: NodeJS.ProcessEnv = {};
loadEnv({ path: ".env", quiet: true, processEnv: fileEnvironment });
loadEnv({
  path: ".env.local-inference",
  quiet: true,
  processEnv: fileEnvironment,
  override: true,
});
const config = parseLocalInferenceConfig({
  ...fileEnvironment,
  ...process.env,
});
const { catalog, publicModel } = createSenseNovaCatalog(
  config.modelId,
  config.region,
);
const engine = new GenerationEngine(
  new SenseNovaAdapter(config.apiKey, config.modelId, config.region),
  catalog,
  new LocalAdmission(limits),
  limits,
  {
    record(entry) {
      if (entry.timeoutCategory && entry.status === "timed_out")
        console.warn(JSON.stringify({ event: "generation_timeout", ...entry }));
    },
  },
  localReasoningDeadlines,
);
const repository = new PrismaConversationRepository(config.databaseUrl);
let available = true;
const lease = new PrincipalLease(config.databaseUrl, config.principalId, () => {
  available = false;
  engine.shutdown();
  server.close();
});
const generation = new PersistentGeneration(repository, engine, limits);
const server = createLocalInferenceServer({
  accessSecret: config.accessSecret,
  webOrigin: config.webOrigin,
  principalId: config.principalId,
  repository,
  generation,
  accessReady: () => available && lease.active,
  limits,
  publicModel,
});
try {
  if (!(await lease.acquire()))
    throw new Error("Another local process owns the configured principal");
  await repository.ensureLocalPrincipal(config.principalId);
  for (let batch = 0; batch < 10; batch++) {
    const recovered = await repository.recoverInterrupted(
      config.principalId,
      100,
    );
    if (recovered === 0) break;
    if (batch === 9)
      throw new Error("Too many interrupted runs to recover safely");
  }
  if (!lease.active)
    throw new Error("Principal lease was lost during recovery");
  server.listen(4100, "127.0.0.1", () => {
    process.stdout.write(
      "ELFI CHAT protected local inference listening on 127.0.0.1:4100\n",
    );
  });
} catch {
  available = false;
  await lease.close().catch(() => undefined);
  await repository.close();
  throw new Error("Protected local persistence could not start safely");
}
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    available = false;
    engine.shutdown();
    server.close(() => {
      void lease.close().finally(() => repository.close());
    });
  });
}
