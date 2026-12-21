CREATE TABLE "AuthThrottleBucket" (
  "key" BYTEA PRIMARY KEY CHECK (octet_length("key") = 32),
  "shard" SMALLINT NOT NULL CHECK ("shard" BETWEEN 0 AND 127),
  "attempts" SMALLINT NOT NULL CHECK ("attempts" BETWEEN 1 AND 30),
  "expiresAt" TIMESTAMPTZ(3) NOT NULL
);

CREATE INDEX "AuthThrottleBucket_shard_idx" ON "AuthThrottleBucket" ("shard");
CREATE INDEX "AuthThrottleBucket_expiresAt_idx" ON "AuthThrottleBucket" ("expiresAt");
