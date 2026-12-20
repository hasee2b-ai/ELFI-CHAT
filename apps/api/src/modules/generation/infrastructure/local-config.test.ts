import { describe, expect, it } from "vitest";
import { parseLocalInferenceConfig } from "./local-config.js";
import { createSenseNovaCatalog } from "./sensenova-catalog.js";
import { configuredExecution } from "../../auth/infrastructure/auth-config.js";

it("admits Flash only through an explicit international restricted-pilot rollout", () => {
  const values = {
    ELFI_AUTH_PAID_INFERENCE: "true",
    ELFI_AUTH_DAILY_CEILING: "5",
    ELFI_AUTH_FLASH_69: "true",
    SENSENOVA_API_KEY: "fixture-key",
    SENSENOVA_MODEL: "sensenova-6.8-flash-lite",
    SENSENOVA_REGION: "international",
  };
  expect(
    configuredExecution(values)?.publicModels.map((model) => model.id),
  ).toEqual(["sensenova-6.8-flash-lite"]);
  const execution = configuredExecution(values, true);
  expect(execution?.publicModels.map((model) => model.id)).toEqual([
    "sensenova-6.8-flash-lite",
    "sensenova-6.9-flash",
  ]);
  expect(execution?.catalog.get("sensenova-6.9-flash")?.thinking).toEqual({
    kind: "effort",
    values: ["none", "low", "high", "max"],
    default: "high",
  });
  expect(execution?.catalog.get("unknown")).toBeUndefined();
  expect(
    configuredExecution({ ...values, SENSENOVA_REGION: "mainland_china" }, true)
      ?.publicModels,
  ).toHaveLength(1);
});

const valid: NodeJS.ProcessEnv = {
  NODE_ENV: "development",
  LOCAL_INFERENCE_ENABLED: "true",
  SENSENOVA_ENABLED: "true",
  WEB_ORIGIN: "http://127.0.0.1:3000",
  LOCAL_INFERENCE_ACCESS_SECRET: "fixture-local-access-secret-32-characters",
  SENSENOVA_API_KEY: "fixture-api-key-no-provider-call",
  SENSENOVA_REGION: "international",
  SENSENOVA_MODEL: "sensenova-6.8-flash-lite",
  LOCAL_PRINCIPAL_ID: "11111111-1111-4111-8111-111111111111",
  DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:55432/fixture",
};

describe("protected local configuration", () => {
  it("fails closed outside explicit development configuration", () => {
    for (const change of [
      { NODE_ENV: "production" },
      { LOCAL_INFERENCE_ENABLED: "false" },
      { SENSENOVA_ENABLED: "false" },
      { WEB_ORIGIN: "http://localhost:3000" },
      { LOCAL_INFERENCE_ACCESS_SECRET: "replace-with-secret" },
      { SENSENOVA_API_KEY: "replace-with-key" },
      { SENSENOVA_MODEL: "invented-model" },
      { SENSENOVA_MODEL: "sensenova-6.7-flash-lite" },
      { SENSENOVA_REGION: "unknown" },
      { LOCAL_PRINCIPAL_ID: "invalid" },
      { DATABASE_URL: "postgresql://fixture:fixture@remote.invalid/fixture" },
    ]) {
      expect(() =>
        parseLocalInferenceConfig({ ...valid, ...change }),
      ).toThrow();
    }
  });

  it("requires an explicit official region and does not infer it from the key", () => {
    const withoutRegion = { ...valid };
    delete withoutRegion.SENSENOVA_REGION;
    expect(() => parseLocalInferenceConfig(withoutRegion)).toThrow(
      "SENSENOVA_REGION",
    );
    expect(parseLocalInferenceConfig(valid).region).toBe("international");
    expect(
      parseLocalInferenceConfig({
        ...valid,
        SENSENOVA_REGION: "mainland_china",
      }).region,
    ).toBe("mainland_china");
  });

  it("advertises documented reasoning for the international candidate only", () => {
    const config = parseLocalInferenceConfig(valid);
    const { catalog, publicModel } = createSenseNovaCatalog(
      config.modelId,
      config.region,
    );
    expect(publicModel).toMatchObject({
      id: "sensenova-6.8-flash-lite",
      preview: true,
      thinking: {
        kind: "effort",
        values: ["none", "low", "medium", "high", "max"],
        default: "high",
      },
    });
    expect(catalog.get("sensenova-6.8-flash-lite")?.streaming).toBe(true);
    expect(catalog.get("sensenova-6.7-flash-lite")).toBeUndefined();
    expect(catalog.get("invented-model")).toBeUndefined();
    expect(JSON.stringify(publicModel)).not.toContain("fixture-api-key");
    expect(
      createSenseNovaCatalog(config.modelId, "mainland_china").publicModel
        .thinking,
    ).toEqual({ kind: "unverified" });
  });
});
