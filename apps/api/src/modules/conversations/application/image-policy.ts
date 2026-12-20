export const imageLimits = {
  fileBytes: 5 * 1024 * 1024,
  contextBytes: 10 * 1024 * 1024,
  perMessage: 4,
  perContext: 8,
  inputPixels: 16_000_000,
  outputEdge: 2048,
  accountBytes: 100 * 1024 * 1024,
  draftLifetimeMs: 30 * 60_000,
} as const;

export type ImageMediaType = "image/png" | "image/jpeg";
export interface PromptImage {
  readonly mediaType: ImageMediaType;
  readonly bytes: Uint8Array;
}
export interface ImageSummary {
  id: string;
  filename: string;
}
export function isImageMediaType(value: unknown): value is ImageMediaType {
  return value === "image/png" || value === "image/jpeg";
}
