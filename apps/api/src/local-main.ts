import { config as loadEnv } from "dotenv";
import { GenerationEngine } from "./modules/generation/application/generation-engine.js";
import { parseGenerationLimits } from "./modules/generation/application/validation.js";
import { LocalAdmission } from "./modules/generation/infrastructure/local-admission.js";
import { parseLocalInferenceConfig } from "./modules/generation/infrastructure/local-config.js";
import { createSenseNovaCatalog } from "./modules/generation/infrastructure/sensenova-catalog.js";
import { SenseNovaAdapter } from "./modules/generation/infrastructure/sensenova-adapter.js";
import { createLocalInferenceServer } from "./modules/generation/presentation/local-server.js";

loadEnv({ path: ".env.local-inference", quiet: true });
const config = parseLocalInferenceConfig(process.env);
const limits = parseGenerationLimits({
  maxConcurrent: 1,
  maxRequestsPerWindow: 5,
});
const { catalog, publicModel } = createSenseNovaCatalog(config.modelId);
const engine = new GenerationEngine(
  new SenseNovaAdapter(config.apiKey, config.modelId, config.region),
  catalog,
  new LocalAdmission(limits),
  limits,
);
const server = createLocalInferenceServer({
  accessSecret: config.accessSecret,
  webOrigin: config.webOrigin,
  engine,
  limits,
  publicModel,
});
server.listen(4100, "127.0.0.1", () => {
  process.stdout.write(
    "ELFI CHAT protected local inference listening on 127.0.0.1:4100\n",
  );
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    engine.shutdown();
    server.close();
  });
}
