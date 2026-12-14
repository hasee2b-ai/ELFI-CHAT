import { isDocumentedSenseNovaModel } from "./sensenova-catalog.js";
import type { DocumentedSenseNovaModel } from "./sensenova-catalog.js";
import { isSenseNovaRegion } from "./sensenova-adapter.js";
import type { SenseNovaRegion } from "./sensenova-adapter.js";

export interface LocalInferenceConfig {
  readonly accessSecret: string;
  readonly apiKey: string;
  readonly modelId: DocumentedSenseNovaModel;
  readonly region: SenseNovaRegion;
  readonly webOrigin: "http://127.0.0.1:3000";
}

/** This configuration is parsed only by the separately launched local process. */
export function parseLocalInferenceConfig(
  values: NodeJS.ProcessEnv,
): LocalInferenceConfig {
  if (values.NODE_ENV !== "development")
    throw new Error("Local inference requires NODE_ENV=development");
  if (
    values.LOCAL_INFERENCE_ENABLED !== "true" ||
    values.SENSENOVA_ENABLED !== "true"
  )
    throw new Error("Local inference must be explicitly enabled");
  if (values.WEB_ORIGIN !== "http://127.0.0.1:3000")
    throw new Error("Local inference requires the loopback web origin");
  const accessSecret = values.LOCAL_INFERENCE_ACCESS_SECRET;
  if (
    !accessSecret ||
    accessSecret.length < 32 ||
    accessSecret.startsWith("replace-")
  )
    throw new Error("LOCAL_INFERENCE_ACCESS_SECRET must be set securely");
  const apiKey = values.SENSENOVA_API_KEY;
  if (!apiKey || apiKey.length < 16 || apiKey.startsWith("replace-"))
    throw new Error(
      "SENSENOVA_API_KEY must be set when local inference is enabled",
    );
  const modelId = values.SENSENOVA_MODEL;
  if (!modelId || !isDocumentedSenseNovaModel(modelId))
    throw new Error("SENSENOVA_MODEL must be a documented, allowlisted model");
  const region = values.SENSENOVA_REGION;
  if (!region || !isSenseNovaRegion(region))
    throw new Error("SENSENOVA_REGION must be international or mainland_china");
  return {
    accessSecret,
    apiKey,
    modelId,
    region,
    webOrigin: "http://127.0.0.1:3000",
  };
}
