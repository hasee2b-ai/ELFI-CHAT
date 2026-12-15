import type { ReasoningEffort } from "../domain/reasoning.js";
import { parseGenerationLimits } from "./validation.js";
import type { GenerationDeadlines } from "./validation.js";

export const localGenerationLimits = parseGenerationLimits({
  maxConcurrent: 1,
  maxRequestsPerWindow: 10,
});

/** Server-owned budgets for the protected local composition. */
export function localReasoningDeadlines(
  effort: ReasoningEffort | undefined,
): GenerationDeadlines {
  if (effort === "high")
    return { stallTimeoutMs: 30_000, overallTimeoutMs: 90_000 };
  if (effort === "max")
    return { stallTimeoutMs: 45_000, overallTimeoutMs: 120_000 };
  return {
    stallTimeoutMs: localGenerationLimits.stallTimeoutMs,
    overallTimeoutMs: localGenerationLimits.overallTimeoutMs,
  };
}
