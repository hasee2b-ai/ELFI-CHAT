export const reasoningEfforts = [
  "none",
  "low",
  "medium",
  "high",
  "max",
] as const;
export type ReasoningEffort = (typeof reasoningEfforts)[number];

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return reasoningEfforts.some((effort) => effort === value);
}

export type ReasoningCapability =
  | { readonly kind: "unverified" }
  | {
      readonly kind: "effort";
      readonly values: readonly ReasoningEffort[];
      readonly default: ReasoningEffort;
    };
