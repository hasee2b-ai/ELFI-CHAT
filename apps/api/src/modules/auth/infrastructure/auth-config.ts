import type { Environment } from "../../../config/environment.js";
import {
  isDocumentedSenseNovaModel,
  createSenseNovaCatalog,
} from "../../generation/infrastructure/sensenova-catalog.js";
import { SenseNovaAdapter } from "../../generation/infrastructure/sensenova-adapter.js";
import { authGenerationPolicy } from "./auth-generation-policy.js";
import { executionMode } from "./execution-mode.js";

const pilotQuotaFlags = [
  "ELFI_AUTH_PILOT_NO_DAILY_LIMIT",
  "ELFI_AUTH_PILOT_NO_ADMISSION_LIMITS",
] as const;

export function pilotQuotaOverrides(
  values: NodeJS.ProcessEnv,
  restrictedPilot: boolean,
) {
  for (const key of pilotQuotaFlags) {
    const flag = values[key];
    if (flag !== undefined && flag !== "true" && flag !== "false")
      throw new Error(key + " must be true or false");
  }
  const disableRollingQuota =
    values.ELFI_AUTH_PILOT_NO_ADMISSION_LIMITS === "true";
  const disableDailyQuota =
    disableRollingQuota || values.ELFI_AUTH_PILOT_NO_DAILY_LIMIT === "true";
  if (
    disableDailyQuota &&
    (!restrictedPilot ||
      values.NODE_ENV !== "development" ||
      values.HOST !== "127.0.0.1" ||
      values.WEB_ORIGIN !== "http://127.0.0.1:3000" ||
      values.ELFI_AUTH_HTTP_LOOPBACK !== "true" ||
      values.ELFI_AUTH_REGISTRATION !== "false")
  )
    throw new Error(
      "Generation quota overrides require the controlled loopback development pilot",
    );
  return { disableRollingQuota, disableDailyQuota };
}

export function validateAuthStartup(
  environment: Environment,
  values: NodeJS.ProcessEnv,
  injectedExecution: boolean,
) {
  const mode = executionMode(environment, values, injectedExecution);
  for (const key of [
    "ELFI_AUTH_ENABLED",
    "ELFI_AUTH_REGISTRATION",
    "ELFI_AUTH_HTTP_LOOPBACK",
    "ELFI_AUTH_PAID_INFERENCE",
    "ELFI_AUTH_FLASH_69",
  ]) {
    const flag = values[key];
    if (flag !== undefined && flag !== "true" && flag !== "false")
      throw new Error(key + " must be true or false");
  }
  if (
    environment.nodeEnv === "production" &&
    (injectedExecution ||
      values.ELFI_AUTH_REGISTRATION === "true" ||
      values.ELFI_AUTH_HTTP_LOOPBACK === "true" ||
      values.ELFI_AUTH_PAID_INFERENCE === "true" ||
      pilotQuotaFlags.some((key) => values[key] === "true") ||
      values.ELFI_AUTH_FLASH_69 === "true")
  )
    throw new Error("Production registration and inference are disabled");
  pilotQuotaOverrides(values, injectedExecution);
  authGenerationPolicy(values);
  return mode;
}

export function authSettings(
  environment: Environment,
  values: NodeJS.ProcessEnv,
) {
  const loopback = values.ELFI_AUTH_HTTP_LOOPBACK === "true";
  const origin = new URL(environment.webOrigin);
  if (
    (environment.host !== "127.0.0.1" &&
      !(
        values.ELFI_AUTH_RELAY_MODE === "remote" &&
        environment.nodeEnv === "production"
      )) ||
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

export function configuredExecution(
  values: NodeJS.ProcessEnv,
  restrictedPilot = false,
) {
  const { disableDailyQuota, disableRollingQuota } = pilotQuotaOverrides(
    values,
    restrictedPilot,
  );
  if (
    values.NODE_ENV === "production" &&
    values.ELFI_AUTH_PAID_INFERENCE === "true"
  )
    throw new Error("Production registration and inference are disabled");
  const { limits, outputTokens } = authGenerationPolicy(values);
  const ceiling = Number(values.ELFI_AUTH_DAILY_CEILING);
  if (
    values.ELFI_AUTH_PAID_INFERENCE !== "true" ||
    (!disableDailyQuota &&
      (!Number.isSafeInteger(ceiling) || ceiling <= 0 || ceiling > 10_000))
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
  const capabilities = createSenseNovaCatalog(
    model,
    region,
    true,
    restrictedPilot && values.ELFI_AUTH_FLASH_69 === "true",
  );
  return {
    dailyLimit: disableDailyQuota ? null : ceiling,
    disableRollingQuota,
    limits,
    outputTokens,
    provider: new SenseNovaAdapter(
      key,
      capabilities.publicModels.map((item) => item.id),
      region,
      undefined,
      outputTokens,
    ),
    ...capabilities,
  };
}
