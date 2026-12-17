CREATE UNIQUE INDEX "Principal_id_kind_key" ON "Principal" ("id", "kind");

CREATE TABLE "UserAccount" (
    "id" UUID PRIMARY KEY,
    "principalId" UUID NOT NULL,
    "principalKind" "PrincipalKind" NOT NULL DEFAULT 'AUTHENTICATED_USER',
    "emailNormalized" VARCHAR(254) NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabledAt" TIMESTAMPTZ(3),
    "generationEnabled" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "UserAccount_authenticated_principal_check"
        CHECK ("principalKind" = 'AUTHENTICATED_USER'),
    CONSTRAINT "UserAccount_principalId_principalKind_fkey"
        FOREIGN KEY ("principalId", "principalKind")
        REFERENCES "Principal" ("id", "kind") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "UserAccount_principalId_key" ON "UserAccount" ("principalId");
CREATE UNIQUE INDEX "UserAccount_principalId_principalKind_key" ON "UserAccount" ("principalId", "principalKind");
CREATE UNIQUE INDEX "UserAccount_emailNormalized_key" ON "UserAccount" ("emailNormalized");

CREATE TABLE "AuthSession" (
    "id" UUID PRIMARY KEY,
    "userId" UUID NOT NULL,
    "tokenHash" BYTEA NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idleExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "absoluteExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    CONSTRAINT "AuthSession_token_digest_check" CHECK (octet_length("tokenHash") = 32),
    CONSTRAINT "AuthSession_expiry_check"
        CHECK ("createdAt" < "idleExpiresAt" AND "idleExpiresAt" <= "absoluteExpiresAt"
            AND ("revokedAt" IS NULL OR "revokedAt" >= "createdAt")),
    CONSTRAINT "AuthSession_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "UserAccount" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AuthSession_tokenHash_key" ON "AuthSession" ("tokenHash");
CREATE INDEX "AuthSession_userId_createdAt_id_idx" ON "AuthSession" ("userId", "createdAt", "id");
CREATE INDEX "AuthSession_idleExpiresAt_id_idx" ON "AuthSession" ("idleExpiresAt", "id");
CREATE INDEX "AuthSession_revokedAt_id_idx" ON "AuthSession" ("revokedAt", "id");

CREATE TABLE "GenerationCoordinator" (
    "realm" VARCHAR(40) PRIMARY KEY,
    "epoch" UUID NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GenerationCoordinator_authenticated_realm_check" CHECK ("realm" = 'authenticated')
);

CREATE INDEX "GenerationRun_ownerId_acceptedAt_idx" ON "GenerationRun" ("ownerId", "acceptedAt");
CREATE INDEX "GenerationRun_acceptedAt_idx" ON "GenerationRun" ("acceptedAt");
