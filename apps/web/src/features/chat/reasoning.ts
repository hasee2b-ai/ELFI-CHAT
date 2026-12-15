export const reasoningOptions = {
  none: {
    label: "Instant",
    description: "Direct answers with reasoning mode off.",
  },
  low: { label: "Low", description: "Lightweight reasoning for simple tasks." },
  medium: {
    label: "Medium",
    description: "Balance reasoning depth and response time.",
  },
  high: { label: "High", description: "For coding and complex analysis." },
  max: {
    label: "Max",
    description: "For demanding tasks that may take more time.",
  },
} as const;

export type ReasoningEffort = keyof typeof reasoningOptions;
export type ThinkingCapability =
  | { readonly kind: "unverified" }
  | {
      readonly kind: "effort";
      readonly values: readonly ReasoningEffort[];
      readonly default: ReasoningEffort;
    };

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return typeof value === "string" && Object.hasOwn(reasoningOptions, value);
}
