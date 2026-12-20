ALTER TABLE "UserAccount" ADD COLUMN "preferredModelId" VARCHAR(100);
ALTER TABLE "Message" ADD COLUMN "inheritedModelId" VARCHAR(100);
ALTER TABLE "Message" ADD CONSTRAINT "Message_inherited_model_check"
  CHECK ("inheritedModelId" IS NULL OR ("inherited" AND "role" = 'ASSISTANT'));

ALTER TABLE "GenerationRun" ADD COLUMN "reasoningTokens" INTEGER, ADD COLUMN "cachedTokens" INTEGER;
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_usage_subset_check" CHECK (
  ("reasoningTokens" IS NULL OR ("outputTokens" IS NOT NULL AND "reasoningTokens" BETWEEN 0 AND "outputTokens")) AND
  ("cachedTokens" IS NULL OR ("inputTokens" IS NOT NULL AND "cachedTokens" BETWEEN 0 AND "inputTokens"))
);

ALTER TABLE "DeletedGenerationAdmission" ADD COLUMN "modelId" VARCHAR(100),
  ADD COLUMN "reasoningTokens" INTEGER, ADD COLUMN "cachedTokens" INTEGER;
ALTER TABLE "DeletedGenerationAdmission" ADD CONSTRAINT "DeletedGenerationAdmission_usage_subset_check" CHECK (
  ("reasoningTokens" IS NULL OR ("outputTokens" IS NOT NULL AND "reasoningTokens" BETWEEN 0 AND "outputTokens")) AND
  ("cachedTokens" IS NULL OR ("inputTokens" IS NOT NULL AND "cachedTokens" BETWEEN 0 AND "inputTokens"))
);
