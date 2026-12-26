import {
  localGenerationLimits,
  localOutputTokenLimit,
} from "../../generation/application/local-resource-policy.js";
import {
  flash,
  flashLite,
  internationalFlashMaxOutputTokens,
} from "../../generation/infrastructure/sensenova-catalog.js";

function boundedOverride(
  values: NodeJS.ProcessEnv,
  key: string,
  ceiling: number,
  fallback = ceiling,
): number {
  const value = values[key];
  if (value === undefined) return fallback;
  const number = Number(value);
  if (
    !Number.isSafeInteger(number) ||
    number < 1 ||
    number > ceiling ||
    String(number) !== value
  )
    throw new Error(`${key} must be an integer between 1 and ${ceiling}`);
  return number;
}

function modelOutputBudget(
  values: NodeJS.ProcessEnv,
  prefix: string,
  ceiling: number,
) {
  const base = boundedOverride(
    values,
    `${prefix}_OUTPUT_TOKENS`,
    ceiling,
    localOutputTokenLimit,
  );
  return {
    standard: boundedOverride(
      values,
      `${prefix}_STANDARD_OUTPUT_TOKENS`,
      ceiling,
      base,
    ),
    highMax: boundedOverride(
      values,
      `${prefix}_HIGH_MAX_OUTPUT_TOKENS`,
      ceiling,
      base,
    ),
  };
}

export function authGenerationPolicy(values: NodeJS.ProcessEnv) {
  return {
    limits: {
      ...localGenerationLimits,
      maxRequestsPerWindow: boundedOverride(
        values,
        "ELFI_AUTH_ROLLING_CEILING",
        localGenerationLimits.maxRequestsPerWindow,
      ),
    },
    outputTokens: {
      [flashLite]: modelOutputBudget(
        values,
        "ELFI_AUTH_FLASH_LITE",
        localOutputTokenLimit,
      ),
      [flash]: modelOutputBudget(
        values,
        "ELFI_AUTH_FLASH",
        values.SENSENOVA_REGION === "international"
          ? internationalFlashMaxOutputTokens
          : localOutputTokenLimit,
      ),
    },
  };
}
