import type { Environment } from "../../../config/environment.js";
import {
  isDocumentedSenseNovaModel,
  createSenseNovaCatalog,
} from "../../generation/infrastructure/sensenova-catalog.js";
import { SenseNovaAdapter } from "../../generation/infrastructure/sensenova-adapter.js";

export function authSettings(
  environment: Environment,
  values: NodeJS.ProcessEnv,
) {
  const loopback = values.ELFI_AUTH_HTTP_LOOPBACK === "true";
  const origin = new URL(environment.webOrigin);
  if (
    environment.host !== "127.0.0.1" ||
    (loopback &&
      (environment.nodeEnv === "production" ||
        origin.protocol !== "http:" ||
        !["localhost", "127.0.0.1"].includes(origin.hostname))) ||
    (!loopback && origin.protocol !== "https:")
  )
    throw new Error(
      "Authenticated API requires a private listener and HTTPS, or explicit HTTP loopback development",
    );
  return {
    origin: origin.origin,
    secure: !loopback,
    registration: values.ELFI_AUTH_REGISTRATION === "true",
  };
}

export function configuredExecution(values: NodeJS.ProcessEnv) {
  const ceiling = Number(values.ELFI_AUTH_DAILY_CEILING);
  if (
    values.ELFI_AUTH_PAID_INFERENCE !== "true" ||
    !Number.isSafeInteger(ceiling) ||
    ceiling <= 0 ||
    ceiling > 10_000
  )
    return undefined;
  const key = values.SENSENOVA_API_KEY;
  const region = values.SENSENOVA_REGION;
  const model = values.SENSENOVA_MODEL;
  if (
    !key?.trim() ||
    key.startsWith("replace-") ||
    (region !== "international" && region !== "mainland_china") ||
    !model ||
    !isDocumentedSenseNovaModel(model)
  )
    return undefined;
  return {
    dailyLimit: ceiling,
    provider: new SenseNovaAdapter(key, model, region),
    ...createSenseNovaCatalog(model, region),
  };
}
