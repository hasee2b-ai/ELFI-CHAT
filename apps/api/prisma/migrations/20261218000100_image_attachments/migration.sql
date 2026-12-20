CREATE TABLE "ImageAttachment" (
  "id" UUID PRIMARY KEY,
  "ownerId" UUID NOT NULL REFERENCES "Principal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "mediaType" TEXT NOT NULL CHECK ("mediaType" IN ('image/jpeg','image/png')),
  "filename" TEXT NOT NULL CHECK (char_length("filename") BETWEEN 1 AND 100),
  "width" INTEGER NOT NULL CHECK ("width" BETWEEN 1 AND 2048),
  "height" INTEGER NOT NULL CHECK ("height" BETWEEN 1 AND 2048),
  "size" INTEGER NOT NULL CHECK ("size" BETWEEN 1 AND 5242880),
  "digest" TEXT NOT NULL CHECK (length("digest") = 64),
  "bytes" BYTEA NOT NULL CHECK (octet_length("bytes") = "size"),
  "expiresAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("id","ownerId")
);
CREATE INDEX "ImageAttachment_ownerId_expiresAt_idx" ON "ImageAttachment" ("ownerId","expiresAt");
CREATE INDEX "ImageAttachment_expiresAt_idx" ON "ImageAttachment" ("expiresAt");

CREATE TABLE "MessageImage" (
  "messageId" UUID NOT NULL,
  "conversationId" UUID NOT NULL,
  "ownerId" UUID NOT NULL,
  "attachmentId" UUID NOT NULL,
  "position" INTEGER NOT NULL CHECK ("position" BETWEEN 0 AND 3),
  PRIMARY KEY ("messageId","position"),
  UNIQUE ("messageId","attachmentId"),
  FOREIGN KEY ("messageId","conversationId") REFERENCES "Message"("id","conversationId") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("conversationId","ownerId") REFERENCES "Conversation"("id","ownerId") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("attachmentId","ownerId") REFERENCES "ImageAttachment"("id","ownerId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "MessageImage_attachmentId_idx" ON "MessageImage" ("attachmentId");
CREATE INDEX "MessageImage_conversationId_idx" ON "MessageImage" ("conversationId");
