import type {
  ModelCapabilities,
  ModelCatalog,
} from "../application/contracts.js";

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
export function createSenseNovaCatalog(modelId: DocumentedSenseNovaModel): {
  catalog: ModelCatalog;
  publicModel: {
    id: string;
    name: string;
    preview: boolean;
    thinking: { kind: "unverified" };
  };
} {
  const capabilities: ModelCapabilities = {
    streaming: true,
    inputModalities: ["text"],
    thinking: { kind: "unverified" },
  };
  return {
    catalog: { get: (id) => (id === modelId ? capabilities : undefined) },
    publicModel: {
      id: modelId,
      ...models[modelId],
      thinking: { kind: "unverified" },
    },
  };
}
