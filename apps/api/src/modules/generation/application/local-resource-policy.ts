import { parseGenerationLimits } from "./validation.js";

export const localOutputTokenLimit = 2000;

export const localGenerationLimits = parseGenerationLimits({
  maxConcurrent: 1,
  maxRequestsPerWindow: 10,
});
