import { describe, expect, it } from "vitest";
import { parseLocalInferenceConfig } from "./local-config.js";
import { createSenseNovaCatalog } from "./sensenova-catalog.js";

const valid: NodeJS.ProcessEnv = {
  NODE_ENV: "development",
  LOCAL_INFERENCE_ENABLED: "true",
  SENSENOVA_ENABLED: "true",
  WEB_ORIGIN: "http://127.0.0.1:3000",
  LOCAL_INFERENCE_ACCESS_SECRET: "fixture-local-access-secret-32-characters",
  SENSENOVA_API_KEY: "fixture-api-key-no-provider-call",
  SENSENOVA_REGION: "international",
  SENSENOVA_MODEL: "sensenova-6.8-flash-lite",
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

  it("exposes one configured documented candidate without claiming entitlement or thinking", () => {
    const config = parseLocalInferenceConfig(valid);
    const { catalog, publicModel } = createSenseNovaCatalog(config.modelId);
    expect(publicModel).toMatchObject({
      id: "sensenova-6.8-flash-lite",
      preview: true,
      thinking: { kind: "unverified" },
    });
    expect(catalog.get("sensenova-6.8-flash-lite")?.streaming).toBe(true);
    expect(catalog.get("sensenova-6.7-flash-lite")).toBeUndefined();
    expect(catalog.get("invented-model")).toBeUndefined();
    expect(JSON.stringify(publicModel)).not.toContain("fixture-api-key");
  });
});
