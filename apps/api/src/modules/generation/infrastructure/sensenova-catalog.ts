import type {
  ModelCapabilities,
  ModelCatalog,
  PublicModel,
} from "../application/contracts.js";
import { reasoningEfforts } from "../domain/reasoning.js";
import type { SenseNovaRegion } from "./sensenova-adapter.js";

export type DocumentedSenseNovaModel = "sensenova-6.8-flash-lite";

const models: Record<
  DocumentedSenseNovaModel,
  { readonly name: string; readonly preview: boolean }
> = {
  "sensenova-6.8-flash-lite": {
    name: "SenseNova 6.8 Flash Lite",
    preview: true,
  },
};

export function isDocumentedSenseNovaModel(
  value: string,
): value is DocumentedSenseNovaModel {
  return Object.hasOwn(models, value);
}

/** A configured candidate is not proof of account entitlement. */
export function createSenseNovaCatalog(
  modelId: DocumentedSenseNovaModel,
  region: SenseNovaRegion,
): {
  catalog: ModelCatalog;
  publicModel: PublicModel;
} {
  const capabilities: ModelCapabilities = {
    streaming: true,
    inputModalities: ["text"],
    thinking:
      region === "international"
        ? { kind: "effort", values: reasoningEfforts, default: "high" }
        : { kind: "unverified" },
  };
  return {
    catalog: { get: (id) => (id === modelId ? capabilities : undefined) },
    publicModel: {
      id: modelId,
      ...models[modelId],
      thinking: capabilities.thinking,
    },
  };
}
