CREATE TABLE "ImageUpload" (
  "id" UUID PRIMARY KEY,
  "ownerId" UUID NOT NULL REFERENCES "Principal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "filename" VARCHAR(240) NOT NULL,
  "inputBytes" INTEGER NOT NULL CHECK ("inputBytes" BETWEEN 1 AND 5242880),
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "claimId" UUID,
  "claimUntil" TIMESTAMPTZ(3),
  "finalizedAt" TIMESTAMPTZ(3),
  "attachmentId" UUID REFERENCES "ImageAttachment"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ImageUpload_claim_valid" CHECK (
    ("claimId" IS NULL AND "claimUntil" IS NULL)
    OR ("claimId" IS NOT NULL AND "claimUntil" IS NOT NULL AND "claimUntil" <= "expiresAt" AND "finalizedAt" IS NULL)
  ),
  CONSTRAINT "ImageUpload_receipt_valid" CHECK ("attachmentId" IS NULL OR "finalizedAt" IS NOT NULL)
);
CREATE UNIQUE INDEX "ImageUpload_attachmentId_key" ON "ImageUpload"("attachmentId");
CREATE INDEX "ImageUpload_expiresAt_id_idx" ON "ImageUpload"("expiresAt", "id");
CREATE INDEX "ImageUpload_ownerId_finalizedAt_idx" ON "ImageUpload"("ownerId", "finalizedAt");

CREATE TABLE "ImageUploadChunk" (
  "uploadId" UUID NOT NULL REFERENCES "ImageUpload"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "position" INTEGER NOT NULL CHECK ("position" BETWEEN 0 AND 2),
  "bytes" BYTEA NOT NULL CHECK (octet_length("bytes") BETWEEN 1 AND 2097152),
  PRIMARY KEY ("uploadId", "position")
);
