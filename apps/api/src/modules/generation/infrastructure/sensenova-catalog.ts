import type {
  ModelCapabilities,
  ModelCatalog,
  PublicModel,
} from "../application/contracts.js";
import { reasoningEfforts } from "../domain/reasoning.js";
import type { SenseNovaRegion } from "./sensenova-adapter.js";

export const flashLite = "sensenova-6.8-flash-lite";
export const flash = "sensenova-6.9-flash";
// The owner-supplied international chat API specification documents this range.
export const internationalFlashMaxOutputTokens = 393_216;
export type DocumentedSenseNovaModel = typeof flashLite;

const models = {
  "sensenova-6.8-flash-lite": {
    name: "SenseNova 6.8 Flash Lite",
    preview: true,
    description: "Fast, lightweight assistance",
  },
  "sensenova-6.9-flash": {
    name: "SenseNova 6.9 Flash",
    preview: true,
    description: "Advanced reasoning and complex tasks",
  },
};

export function isDocumentedSenseNovaModel(
  value: string,
): value is DocumentedSenseNovaModel {
  return value === flashLite;
}

/** A configured candidate is not proof of account entitlement. */
export function createSenseNovaCatalog(
  modelId: DocumentedSenseNovaModel,
  region: SenseNovaRegion,
  authenticatedImages = false,
  enableFlash = false,
): {
  catalog: ModelCatalog;
  publicModel: PublicModel;
  publicModels: PublicModel[];
} {
  const capabilities: ModelCapabilities = {
    streaming: true,
    inputModalities:
      authenticatedImages && region === "international"
        ? ["text", "image"]
        : ["text"],
    thinking:
      region === "international"
        ? { kind: "effort", values: reasoningEfforts, default: "high" }
        : { kind: "unverified" },
  };
  const publicModel: PublicModel = {
    id: modelId,
    name: models[modelId].name,
    preview: models[modelId].preview,
    ...(authenticatedImages
      ? { description: models[modelId].description }
      : {}),
    thinking: capabilities.thinking,
    ...(capabilities.inputModalities.includes("image")
      ? { imageInput: true }
      : {}),
  };
  const advanced: ModelCapabilities | undefined =
    enableFlash && authenticatedImages && region === "international"
      ? {
          streaming: true,
          contextWindowTokens: 1_000_000,
          // ELFI CHAT rollout restriction pending application-path image verification.
          inputModalities: ["text"],
          thinking: {
            kind: "effort",
            values: ["none", "low", "high", "max"],
            default: "high",
          },
        }
      : undefined;
  const publicModels = [publicModel];
  if (advanced)
    publicModels.push({
      id: flash,
      ...models[flash],
      thinking: advanced.thinking,
      ...(advanced.inputModalities.includes("image")
        ? { imageInput: true }
        : {}),
      liveVerified: false,
    });
  return {
    publicModel,
    publicModels,
    catalog: {
      get: (id) =>
        id === modelId ? capabilities : id === flash ? advanced : undefined,
    },
  };
}
