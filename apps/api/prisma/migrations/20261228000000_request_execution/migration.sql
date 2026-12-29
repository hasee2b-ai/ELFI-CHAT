CREATE TABLE "RequestExecution" (
    "fence" BIGSERIAL PRIMARY KEY,
    "runId" UUID NOT NULL UNIQUE,
    "ownerId" UUID NOT NULL REFERENCES "Principal"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    "sessionId" UUID NOT NULL,
    "invocationId" UUID NOT NULL UNIQUE,
    "processHost" VARCHAR(255) NOT NULL,
    "processId" INTEGER NOT NULL CHECK ("processId" > 0),
    "acceptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "leaseUntil" TIMESTAMPTZ(3) NOT NULL,
    "deadlineAt" TIMESTAMPTZ(3) NOT NULL,
    "dispatchAt" TIMESTAMPTZ(3),
    "cancelAt" TIMESTAMPTZ(3),
    "quarantinedAt" TIMESTAMPTZ(3),
    "quarantineReason" VARCHAR(40),
    "releasedAt" TIMESTAMPTZ(3),
    "releaseEvidence" VARCHAR(40),
    "releasedBy" TEXT,
    CONSTRAINT "RequestExecution_lease_bounds" CHECK (
      "acceptedAt" <= "leaseUntil" AND "leaseUntil" <= "deadlineAt" + interval '5 seconds'
    ),
    CONSTRAINT "RequestExecution_quarantine_evidence" CHECK (
      ("quarantinedAt" IS NULL AND "quarantineReason" IS NULL)
      OR ("quarantinedAt" IS NOT NULL AND "dispatchAt" IS NOT NULL
          AND "quarantineReason" IN ('LEASE_EXPIRED_AFTER_GRANT', 'STOP_UNCONFIRMED')
          AND "quarantineReason" IS NOT NULL)
    ),
    CONSTRAINT "RequestExecution_release_evidence" CHECK (
      ("releasedAt" IS NULL AND "releaseEvidence" IS NULL AND "releasedBy" IS NULL)
      OR ("releasedAt" IS NOT NULL AND "releaseEvidence" IS NOT NULL AND "releasedBy" IS NOT NULL
        AND (("quarantinedAt" IS NULL AND "releaseEvidence" IN ('NO_DISPATCH', 'SYNTHETIC_STOPPED'))
          OR ("quarantinedAt" IS NOT NULL AND "releaseEvidence" = 'SYNTHETIC_PROCESS_EXIT')))
    )
);

CREATE UNIQUE INDEX "RequestExecution_single_open_slot"
    ON "RequestExecution" ((1)) WHERE "releasedAt" IS NULL;

-- Preserve the synthetic realm marker even if a pre-upgrade persistent binary is started.
CREATE FUNCTION "protect_request_execution_realm"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."realm" = 'authenticated'
       AND OLD."epoch" = '00000000-0000-0000-0000-000000000002'::uuid THEN
        IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION 'Request-scoped execution realm is sealed';
        END IF;
        IF NEW."realm" <> OLD."realm" OR NEW."epoch" <> OLD."epoch" THEN
            RAISE EXCEPTION 'Request-scoped execution realm is sealed';
        END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "GenerationCoordinator_protect_request_realm"
BEFORE UPDATE OR DELETE ON "GenerationCoordinator"
FOR EACH ROW EXECUTE FUNCTION "protect_request_execution_realm"();
