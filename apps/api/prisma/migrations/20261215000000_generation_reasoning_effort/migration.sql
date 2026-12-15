CREATE TYPE "ReasoningEffort" AS ENUM ('none', 'low', 'medium', 'high', 'max');

ALTER TABLE "GenerationRun" ADD COLUMN "reasoningEffort" "ReasoningEffort";
