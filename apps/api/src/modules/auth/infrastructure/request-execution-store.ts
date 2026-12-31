import { hostname } from "node:os";
import type {
  Prisma,
  PrismaClient,
  RequestExecution,
} from "../../../generated/prisma/index.js";
import { GenerationError } from "../../generation/application/generation-error.js";
import type { GenerationLimits } from "../../generation/application/validation.js";
import type { TerminalRecord } from "../../conversations/application/contracts.js";
import {
  enforceAuthenticatedQuotas,
  findAdmissionKey,
} from "../../conversations/infrastructure/generation-admissions.js";

import {
  authenticatedRealm,
  requestDatabaseName,
  requestRealmEpoch,
} from "./execution-mode.js";
import { hasLiveExecutionSession } from "./prisma-auth-repository.js";
export const requestLeaseMs = 15_000;
export const renewalIntervalMs = 3_000;
const terminalGraceMs = 5_000;
export const requestTransaction = { maxWait: 1_000, timeout: 3_000 };
export const activeRuns = ["PENDING", "RUNNING", "CANCELLING"] as const;

export interface ExecutionIdentity {
  id: string;
  principalId: string;
}

export interface ExecutionClaim extends ExecutionIdentity {
  invocationId: string;
  runId: string;
  fence: bigint;
}

export class RequestExecutionStore {
  constructor(
    private readonly client: PrismaClient,
    private readonly hostedDatabase?: string,
  ) {}

  async initialize(): Promise<void> {
    await this.transaction((tx) => this.initializeInTransaction(tx));
  }

  async initializeInTransaction(tx: Prisma.TransactionClient): Promise<void> {
    const [database] = await tx.$queryRaw<
      { name: string; role: string }[]
    >`SELECT current_database() AS name, current_user AS role`;
    if (
      !database ||
      (this.hostedDatabase
        ? database.name !== this.hostedDatabase ||
          database.role !== "elfi_synthetic_runtime"
        : !requestDatabaseName.test(database.name))
    ) {
      throw new GenerationError("GENERATION_UNAVAILABLE");
    }
    // Non-transferable mode claim. A persistent realm cannot be silently switched.
    await tx.$executeRaw`
      INSERT INTO "GenerationCoordinator" (realm, epoch)
      VALUES (${authenticatedRealm}, ${requestRealmEpoch}::uuid)
      ON CONFLICT (realm) DO NOTHING
    `;
    await this.lockRealm(tx);
  }

  async available(): Promise<boolean> {
    const [result] = await this.client.$queryRaw<{ allowed: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM "GenerationCoordinator"
        WHERE realm = ${authenticatedRealm} AND epoch = ${requestRealmEpoch}::uuid
      ) AND NOT EXISTS (
        SELECT 1 FROM "RequestExecution"
        WHERE "releasedAt" IS NULL AND (
          "quarantinedAt" IS NOT NULL OR
          ("dispatchAt" IS NOT NULL AND "leaseUntil" <= clock_timestamp())
        )
      ) AS allowed
    `;
    return result?.allowed === true;
  }

  async checkAdmission(
    tx: Prisma.TransactionClient,
    identity: ExecutionIdentity,
    limits: GenerationLimits,
    dailyLimit: number,
    submission: { key: string; requestHash: string },
  ): Promise<void> {
    await this.lockRealm(tx);
    await this.requireSession(tx, identity);
    const existing = await findAdmissionKey(
      tx,
      identity.principalId,
      submission.key,
    );
    if (existing)
      throw new GenerationError(
        existing.requestHash === submission.requestHash
          ? "DUPLICATE_REQUEST"
          : "IDEMPOTENCY_CONFLICT",
      );
    const slot = await this.openSlot(tx);
    if (slot)
      throw new GenerationError(
        slot.quarantinedAt ? "GENERATION_UNAVAILABLE" : "CONCURRENCY_LIMIT",
      );
    await enforceAuthenticatedQuotas(
      tx,
      identity.principalId,
      await this.now(tx),
      limits,
      dailyLimit,
    );
  }

  async reserve(
    tx: Prisma.TransactionClient,
    identity: ExecutionIdentity,
    invocationId: string,
    runId: string,
    absoluteMs: number,
  ): Promise<ExecutionClaim> {
    const [row] = await tx.$queryRaw<{ fence: bigint }[]>`
      INSERT INTO "RequestExecution"
        ("runId", "ownerId", "sessionId", "invocationId", "processHost", "processId", "acceptedAt", "leaseUntil", "deadlineAt")
      SELECT r.id, r."ownerId", ${identity.id}::uuid, ${invocationId}::uuid, ${hostname()}, ${process.pid}, t.now,
        t.now + LEAST(${requestLeaseMs}::int, ${absoluteMs}::int + ${terminalGraceMs}::int) * interval '1 millisecond',
        t.now + ${absoluteMs}::int * interval '1 millisecond'
      FROM "GenerationRun" r CROSS JOIN (SELECT clock_timestamp() AS now) t
      WHERE r.id = ${runId}::uuid AND r."ownerId" = ${identity.principalId}::uuid
      RETURNING fence
    `;
    if (!row) throw new GenerationError("STORAGE_UNAVAILABLE");
    return { ...identity, invocationId, runId, fence: row.fence };
  }

  async assertOwned(
    tx: Prisma.TransactionClient,
    claim: ExecutionClaim,
  ): Promise<RequestExecution> {
    await this.lockRealm(tx);
    const slot = await this.openSlot(tx);
    if (
      !slot ||
      slot.fence !== claim.fence ||
      slot.invocationId !== claim.invocationId ||
      slot.runId !== claim.runId ||
      slot.ownerId !== claim.principalId ||
      slot.sessionId !== claim.id ||
      slot.quarantinedAt ||
      slot.leaseUntil <= (await this.now(tx))
    )
      throw new GenerationError("STORAGE_UNAVAILABLE");
    return slot;
  }

  async verifyWrite(
    tx: Prisma.TransactionClient,
    claim: ExecutionClaim,
  ): Promise<void> {
    const [row] = await tx.$queryRaw<{ live: boolean }[]>`
      SELECT "leaseUntil" > clock_timestamp() AS live
      FROM "RequestExecution" WHERE fence = ${claim.fence} AND "invocationId" = ${claim.invocationId}::uuid
    `;
    if (row?.live !== true) throw new GenerationError("STORAGE_UNAVAILABLE");
  }

  async grantDispatch(claim: ExecutionClaim): Promise<boolean> {
    return this.transaction(async (tx) => {
      const slot = await this.assertOwned(tx, claim);
      if (
        slot.cancelAt ||
        slot.dispatchAt ||
        slot.deadlineAt <= (await this.now(tx))
      )
        return false;
      if (!(await this.liveSession(tx, claim))) return false;
      const granted = await tx.$executeRaw`
        UPDATE "RequestExecution" SET "dispatchAt" = clock_timestamp()
        WHERE fence = ${claim.fence} AND "leaseUntil" > clock_timestamp()
          AND "deadlineAt" > clock_timestamp() AND "dispatchAt" IS NULL
      `;
      return granted === 1;
    });
  }

  async renew(
    claim: ExecutionClaim,
  ): Promise<"active" | "cancelled" | "session_invalid" | "deadline"> {
    return this.transaction(async (tx) => {
      const slot = await this.assertOwned(tx, claim);
      if (slot.cancelAt) return "cancelled";
      if (!(await this.liveSession(tx, claim))) return "session_invalid";
      const updated = await tx.$executeRaw`
        UPDATE "RequestExecution"
        SET "leaseUntil" = LEAST("deadlineAt" + ${terminalGraceMs}::int * interval '1 millisecond',
          clock_timestamp() + ${requestLeaseMs}::int * interval '1 millisecond')
        WHERE fence = ${claim.fence} AND "leaseUntil" > clock_timestamp()
          AND "deadlineAt" > clock_timestamp()
      `;
      return updated === 1 ? "active" : "deadline";
    });
  }

  async cancel(identity: ExecutionIdentity, runId: string): Promise<void> {
    await this.transaction(async (tx) => {
      await this.lockRealm(tx);
      if (!(await this.liveSession(tx, identity, false))) return;
      const changed = await tx.$executeRaw`
        UPDATE "RequestExecution" SET "cancelAt" = clock_timestamp()
        WHERE "runId" = ${runId}::uuid AND "ownerId" = ${identity.principalId}::uuid
          AND "releasedAt" IS NULL AND "quarantinedAt" IS NULL AND "cancelAt" IS NULL
      `;
      if (changed)
        await tx.generationRun.updateMany({
          where: {
            id: runId,
            ownerId: identity.principalId,
            status: { in: [...activeRuns] },
          },
          data: { status: "CANCELLING" },
        });
    });
  }

  async finish(
    tx: Prisma.TransactionClient,
    claim: ExecutionClaim,
    record: TerminalRecord,
    syntheticStopped: boolean,
  ): Promise<TerminalRecord["status"]> {
    const slot = await this.assertOwned(tx, claim);
    if (!slot.dispatchAt || syntheticStopped) {
      await this.release(
        tx,
        slot.fence,
        slot.dispatchAt ? "SYNTHETIC_STOPPED" : "NO_DISPATCH",
      );
    } else {
      await this.quarantine(tx, slot.fence, "STOP_UNCONFIRMED");
    }
    return slot.cancelAt ? "CANCELLED" : record.status;
  }

  async reconcile(): Promise<void> {
    await this.transaction(async (tx) => {
      await this.lockRealm(tx);
      const slot = await this.openSlot(tx);
      if (!slot || slot.quarantinedAt || slot.leaseUntil > (await this.now(tx)))
        return;
      await tx.$executeRaw`
        UPDATE "GenerationRun" SET status = 'INTERRUPTED', "finishedAt" = clock_timestamp(),
          "safeErrorCode" = 'PROCESS_INTERRUPTED'
        WHERE id = ${slot.runId}::uuid AND "ownerId" = ${slot.ownerId}::uuid
          AND status IN ('PENDING', 'RUNNING', 'CANCELLING')
      `;
      if (slot.dispatchAt)
        await this.quarantine(tx, slot.fence, "LEASE_EXPIRED_AFTER_GRANT");
      else await this.release(tx, slot.fence, "NO_DISPATCH");
    });
  }

  // Operator-only, used solely from the isolated synthetic composition's local command.
  async recoverSynthetic(
    runId: string,
  ): Promise<"released" | "already_released" | "unavailable"> {
    if (this.hostedDatabase) return "unavailable";
    return this.transaction(async (tx) => {
      await this.lockRealm(tx);
      const row = await tx.requestExecution.findUnique({ where: { runId } });
      if (row?.releaseEvidence === "SYNTHETIC_PROCESS_EXIT")
        return "already_released";
      if (
        !row?.quarantinedAt ||
        row.releasedAt ||
        row.leaseUntil > (await this.now(tx)) ||
        row.processHost !== hostname() ||
        !processExited(row.processId)
      )
        return "unavailable";
      await this.release(tx, row.fence, "SYNTHETIC_PROCESS_EXIT");
      return "released";
    });
  }

  async inspect(runId: string) {
    return this.client.requestExecution.findUnique({
      where: { runId },
      select: {
        runId: true,
        fence: true,
        invocationId: true,
        processHost: true,
        processId: true,
        acceptedAt: true,
        leaseUntil: true,
        deadlineAt: true,
        dispatchAt: true,
        cancelAt: true,
        quarantinedAt: true,
        quarantineReason: true,
        releasedAt: true,
        releasedBy: true,
        releaseEvidence: true,
      },
    });
  }

  private transaction<T>(change: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.client.$transaction(change, requestTransaction);
  }

  private async lockRealm(tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SET LOCAL lock_timeout = '750ms'`;
    const [row] = await tx.$queryRaw<{ epoch: string }[]>`
      SELECT epoch FROM "GenerationCoordinator"
      WHERE realm = ${authenticatedRealm}
        AND CASE WHEN ${this.hostedDatabase ?? null}::text IS NULL
          THEN current_database()::text ~ ${requestDatabaseName.source}
          ELSE current_database()::text = ${this.hostedDatabase ?? null}::text
        END
      FOR UPDATE
    `;
    if (row?.epoch !== requestRealmEpoch)
      throw new GenerationError("GENERATION_UNAVAILABLE");
  }

  private openSlot(tx: Prisma.TransactionClient) {
    return tx.requestExecution.findFirst({ where: { releasedAt: null } });
  }

  private async now(tx: Prisma.TransactionClient): Promise<Date> {
    const [row] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    if (!row) throw new GenerationError("STORAGE_UNAVAILABLE");
    return row.now;
  }

  private async liveSession(
    tx: Prisma.TransactionClient,
    identity: ExecutionIdentity,
    entitled = true,
  ): Promise<boolean> {
    return hasLiveExecutionSession(
      tx,
      identity.id,
      identity.principalId,
      entitled,
    );
  }

  private async requireSession(
    tx: Prisma.TransactionClient,
    identity: ExecutionIdentity,
  ) {
    if (!(await this.liveSession(tx, identity)))
      throw new GenerationError("GENERATION_UNAVAILABLE");
  }

  private async quarantine(
    tx: Prisma.TransactionClient,
    fence: bigint,
    reason: "LEASE_EXPIRED_AFTER_GRANT" | "STOP_UNCONFIRMED",
  ) {
    await tx.$executeRaw`
      UPDATE "RequestExecution" SET "quarantinedAt" = clock_timestamp(), "quarantineReason" = ${reason}
      WHERE fence = ${fence} AND "releasedAt" IS NULL AND "quarantinedAt" IS NULL
    `;
  }

  private async release(
    tx: Prisma.TransactionClient,
    fence: bigint,
    evidence: "NO_DISPATCH" | "SYNTHETIC_STOPPED" | "SYNTHETIC_PROCESS_EXIT",
  ) {
    await tx.$executeRaw`
      UPDATE "RequestExecution" SET "releasedAt" = clock_timestamp(), "releaseEvidence" = ${evidence},
        "releasedBy" = session_user WHERE fence = ${fence} AND "releasedAt" IS NULL
    `;
  }
}

function processExited(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ESRCH";
  }
}
