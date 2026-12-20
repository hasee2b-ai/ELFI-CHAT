ALTER TABLE "Conversation" ADD COLUMN "pinnedAt" TIMESTAMPTZ(3);

CREATE INDEX "Conversation_pinned_history_idx"
ON "Conversation" ("ownerId", "pinnedAt" DESC NULLS LAST, "lastActivityAt" DESC, "id" DESC);

CREATE TABLE "DeletedGenerationAdmission" (
  "ownerId" UUID NOT NULL REFERENCES "Principal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "idempotencyKey" VARCHAR(128) NOT NULL,
  "requestHash" CHAR(64) NOT NULL,
  "acceptedAt" TIMESTAMPTZ(3) NOT NULL,
  "inputTokens" INTEGER,
  "outputTokens" INTEGER,
  "totalTokens" INTEGER,
  CONSTRAINT "DeletedGenerationAdmission_pkey" PRIMARY KEY ("ownerId", "idempotencyKey"),
  CONSTRAINT "DeletedGenerationAdmission_usage_check"
    CHECK ("inputTokens" >= 0 AND "outputTokens" >= 0 AND "totalTokens" >= 0)
);

CREATE INDEX "DeletedGenerationAdmission_ownerId_acceptedAt_idx"
ON "DeletedGenerationAdmission" ("ownerId", "acceptedAt");
CREATE INDEX "DeletedGenerationAdmission_acceptedAt_idx"
ON "DeletedGenerationAdmission" ("acceptedAt");
