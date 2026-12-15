-- CreateEnum
CREATE TYPE "PrincipalKind" AS ENUM ('LOCAL_DEVELOPMENT');

-- CreateEnum
CREATE TYPE "MessageRole" AS ENUM ('USER', 'ASSISTANT');

-- CreateEnum
CREATE TYPE "GenerationRunStatus" AS ENUM ('PENDING', 'RUNNING', 'CANCELLING', 'COMPLETED', 'CANCELLED', 'FAILED', 'TIMED_OUT', 'INTERRUPTED');

-- CreateTable
CREATE TABLE "Principal" (
    "id" UUID NOT NULL,
    "kind" "PrincipalKind" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Principal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActivityAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nextMessageSequence" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "role" "MessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GenerationRun" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "userMessageId" UUID NOT NULL,
    "assistantMessageId" UUID NOT NULL,
    "modelId" VARCHAR(100) NOT NULL,
    "status" "GenerationRunStatus" NOT NULL DEFAULT 'PENDING',
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "safeErrorCode" VARCHAR(64),
    "acceptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "firstTextLatencyMs" INTEGER,
    "totalDurationMs" INTEGER,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "totalTokens" INTEGER,

    CONSTRAINT "GenerationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Conversation_ownerId_lastActivityAt_id_idx" ON "Conversation"("ownerId", "lastActivityAt" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_id_ownerId_key" ON "Conversation"("id", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "Message_id_conversationId_key" ON "Message"("id", "conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "Message_conversationId_sequence_key" ON "Message"("conversationId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "GenerationRun_assistantMessageId_key" ON "GenerationRun"("assistantMessageId");

-- CreateIndex
CREATE INDEX "GenerationRun_conversationId_acceptedAt_id_idx" ON "GenerationRun"("conversationId", "acceptedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "GenerationRun_ownerId_idempotencyKey_key" ON "GenerationRun"("ownerId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "GenerationRun_assistantMessageId_conversationId_key" ON "GenerationRun"("assistantMessageId", "conversationId");

-- Only one nonterminal generation can own a conversation at a time.
CREATE UNIQUE INDEX "GenerationRun_one_active_per_conversation_idx"
ON "GenerationRun"("conversationId")
WHERE "status" IN ('PENDING', 'RUNNING', 'CANCELLING');

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Principal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Principal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_conversationId_ownerId_fkey" FOREIGN KEY ("conversationId", "ownerId") REFERENCES "Conversation"("id", "ownerId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_userMessageId_conversationId_fkey" FOREIGN KEY ("userMessageId", "conversationId") REFERENCES "Message"("id", "conversationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_assistantMessageId_conversationId_fkey" FOREIGN KEY ("assistantMessageId", "conversationId") REFERENCES "Message"("id", "conversationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_sequence_positive"
CHECK ("nextMessageSequence" >= 1);
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_title_nonempty"
CHECK (length(btrim("title")) > 0);
ALTER TABLE "Message" ADD CONSTRAINT "Message_sequence_positive"
CHECK ("sequence" >= 1);
ALTER TABLE "Message" ADD CONSTRAINT "Message_user_content_nonempty"
CHECK ("role" <> 'USER' OR length(btrim("content")) > 0);
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_request_hash_valid"
CHECK ("requestHash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_key_valid"
CHECK ("idempotencyKey" ~ '^[A-Za-z0-9_-]{8,128}$');
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_model_valid"
CHECK ("modelId" ~ '^[A-Za-z0-9._-]{1,100}$');
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_timing_nonnegative"
CHECK (("firstTextLatencyMs" IS NULL OR "firstTextLatencyMs" >= 0)
  AND ("totalDurationMs" IS NULL OR "totalDurationMs" >= 0)
  AND ("firstTextLatencyMs" IS NULL OR "totalDurationMs" IS NULL OR "firstTextLatencyMs" <= "totalDurationMs"));
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_usage_nonnegative"
CHECK (("inputTokens" IS NULL OR "inputTokens" >= 0)
  AND ("outputTokens" IS NULL OR "outputTokens" >= 0)
  AND ("totalTokens" IS NULL OR "totalTokens" >= 0));
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_finished_at_matches_status"
CHECK (("status" IN ('COMPLETED', 'CANCELLED', 'FAILED', 'TIMED_OUT', 'INTERRUPTED')) = ("finishedAt" IS NOT NULL));
