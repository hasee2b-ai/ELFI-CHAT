import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../generated/prisma/index.js";
import { PrincipalLease } from "../../conversations/infrastructure/principal-lease.js";
import { PrismaConversationRepository } from "../../conversations/infrastructure/prisma-conversation-repository.js";
import { PersistentGeneration } from "../../conversations/application/persistent-generation.js";
import { GenerationEngine } from "../../generation/application/generation-engine.js";
import type { GenerationSession } from "../../generation/application/generation-engine.js";
import type {
  AIProvider,
  ModelCatalog,
} from "../../generation/application/contracts.js";
import { GenerationError } from "../../generation/application/generation-error.js";
import { localGenerationLimits } from "../../generation/application/local-resource-policy.js";
import type { GenerationLimits } from "../../generation/application/validation.js";
import { LocalAdmission } from "../../generation/infrastructure/local-admission.js";
import { enforceAuthenticatedQuotas } from "../../conversations/infrastructure/generation-admissions.js";
import {
  authenticatedRealm as realm,
  requestRealmEpoch,
} from "./execution-mode.js";
import type { AuthenticatedExecutor } from "../application/authenticated-executor.js";
import type { SessionIdentity } from "../application/authentication.js";
import { generationDiagnostics } from "./generation-diagnostics.js";
const active = ["PENDING", "RUNNING", "CANCELLING"] as const;

export class AuthenticatedGeneration implements AuthenticatedExecutor {
  private readonly epoch = randomUUID();
  private readonly lease: PrincipalLease;
  private readonly engine: GenerationEngine;
  private readonly runs = new Map<
    string,
    { sessionId: string; ownerId: string; run: GenerationSession }
  >();
  private ready = false;
  readonly generation: PersistentGeneration;

  constructor(
    private readonly client: PrismaClient,
    databaseUrl: string,
    provider: AIProvider,
    catalog: ModelCatalog,
    private readonly dailyLimit: number | null,
    private readonly allowedPrincipalId?: string,
    readonly limits: GenerationLimits = localGenerationLimits,
    private readonly disableRollingQuota = false,
  ) {
    if (dailyLimit === null && !allowedPrincipalId)
      throw new Error("The daily override requires a restricted principal");
    if (disableRollingQuota && dailyLimit !== null)
      throw new Error("The rolling override requires the pilot quota policy");
    this.engine = new GenerationEngine(
      provider,
      catalog,
      new LocalAdmission(this.limits, undefined, !disableRollingQuota),
      this.limits,
      generationDiagnostics,
    );
    this.lease = new PrincipalLease(
      databaseUrl,
      realm,
      () => {
        this.ready = false;
        this.engine.shutdown();
      },
      "elfi-generation-realm",
    );
    const repository = new PrismaConversationRepository(client, (tx, owner) =>
      this.fence(tx, owner),
    );
    this.generation = new PersistentGeneration(
      repository,
      this.engine,
      this.limits,
      true,
    );
  }

  get available(): boolean {
    return this.ready && this.lease.active;
  }

  allows(principalId: string): boolean {
    return (
      this.available &&
      (this.allowedPrincipalId === undefined ||
        this.allowedPrincipalId === principalId)
    );
  }

  async start(): Promise<void> {
    if (!(await this.lease.acquire()))
      throw new Error(
        "Authenticated executor already holds the database lease",
      );
    const claimed = await this.client.$executeRaw`
      INSERT INTO "GenerationCoordinator" (realm, epoch)
      VALUES (${realm}, ${this.epoch}::uuid)
      ON CONFLICT (realm) DO UPDATE
      SET epoch = EXCLUDED.epoch, "updatedAt" = clock_timestamp()
      WHERE "GenerationCoordinator".epoch <> ${requestRealmEpoch}::uuid
    `;
    if (claimed !== 1) {
      await this.lease.close();
      throw new Error(
        "Authenticated execution realm uses request-scoped coordination",
      );
    }
    for (let batch = 0; batch < 10; batch++) {
      const recovered = await this.client.$transaction(async (tx) => {
        await this.checkEpoch(tx);
        const runs = await tx.generationRun.findMany({
          where: {
            owner: { kind: "AUTHENTICATED_USER" },
            status: { in: [...active] },
          },
          select: { id: true },
          orderBy: [{ acceptedAt: "asc" }, { id: "asc" }],
          take: 100,
        });
        const result = await tx.generationRun.updateMany({
          where: {
            id: { in: runs.map((run) => run.id) },
            status: { in: [...active] },
          },
          data: {
            status: "INTERRUPTED",
            finishedAt: new Date(),
            safeErrorCode: "PROCESS_INTERRUPTED",
          },
        });
        return result.count;
      });
      if (!recovered) {
        this.ready = true;
        return;
      }
    }
    throw new Error("Authenticated executor recovery limit was reached");
  }

  private async checkEpoch(tx: Prisma.TransactionClient): Promise<void> {
    if (!this.lease.active) throw new GenerationError("GENERATION_UNAVAILABLE");
    const [row] = await tx.$queryRaw<{ epoch: string }[]>`
      SELECT "epoch" FROM "GenerationCoordinator" WHERE "realm" = ${realm} FOR SHARE
    `;
    if (row?.epoch !== this.epoch || !this.lease.active)
      throw new GenerationError("GENERATION_UNAVAILABLE");
  }

  private async fence(
    tx: Prisma.TransactionClient,
    owner?: string,
  ): Promise<void> {
    if (!owner) return this.checkEpoch(tx);
    const [coordinator] = await tx.$queryRaw<{ epoch: string }[]>`
      SELECT "epoch" FROM "GenerationCoordinator" WHERE "realm" = ${realm} FOR UPDATE
    `;
    if (coordinator?.epoch !== this.epoch || !this.allows(owner))
      throw new GenerationError("GENERATION_UNAVAILABLE");
    const account = await tx.userAccount.findUnique({
      where: { principalId: owner },
      select: { generationEnabled: true, disabledAt: true },
    });
    if (
      !this.allows(owner) ||
      !account?.generationEnabled ||
      account.disabledAt
    )
      throw new GenerationError("GENERATION_UNAVAILABLE");
    if (this.disableRollingQuota) return;
    await enforceAuthenticatedQuotas(
      tx,
      owner,
      new Date(),
      this.limits,
      this.dailyLimit,
    );
  }

  track(
    sessionId: string,
    ownerId: string,
    run: GenerationSession,
  ): () => void {
    this.runs.set(run.runId, { sessionId, ownerId, run });
    return () => {
      this.runs.delete(run.runId);
    };
  }

  async begin(body: unknown, identity: SessionIdentity, key: unknown) {
    const result = await this.generation.begin(body, identity.principalId, key);
    return {
      ...result,
      cleanup: this.track(identity.id, identity.principalId, result.session),
    };
  }

  cancel(ownerId: string, runId: string): void {
    const entry = this.runs.get(runId);
    if (entry?.ownerId === ownerId) entry.run.cancel("client_request");
  }

  revokeSessions(ids: string[]): void {
    for (const entry of this.runs.values())
      if (ids.includes(entry.sessionId)) entry.run.cancel("session_invalid");
  }

  drain(): void {
    this.ready = false;
    this.engine.shutdown();
  }

  async close(): Promise<void> {
    this.drain();
    await this.lease.close();
  }
}
