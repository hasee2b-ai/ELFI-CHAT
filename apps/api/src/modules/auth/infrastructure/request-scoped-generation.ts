import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../../generated/prisma/index.js";
import { PersistentGeneration } from "../../conversations/application/persistent-generation.js";
import { PrismaConversationRepository } from "../../conversations/infrastructure/prisma-conversation-repository.js";
import { GenerationEngine } from "../../generation/application/generation-engine.js";
import { GenerationError } from "../../generation/application/generation-error.js";
import type { GenerationLimits } from "../../generation/application/validation.js";
import type { AuthenticatedExecutor } from "../application/authenticated-executor.js";
import type { SessionIdentity } from "../application/authentication.js";
import { generationDiagnostics } from "./generation-diagnostics.js";
import {
  RequestExecutionFixture,
  syntheticCatalog,
} from "./request-execution-fixture.js";
import {
  renewalIntervalMs,
  RequestExecutionStore,
  requestTransaction,
} from "./request-execution-store.js";
import type { ExecutionClaim } from "./request-execution-store.js";

export class RequestScopedGeneration implements AuthenticatedExecutor {
  private started = false;
  private readonly store: RequestExecutionStore;

  constructor(
    private readonly client: PrismaClient,
    readonly limits: GenerationLimits,
    private readonly dailyLimit: number,
    private readonly delayMs: number,
    hostedDatabase?: string,
  ) {
    this.store = new RequestExecutionStore(client, hostedDatabase);
  }

  async start(): Promise<void> {
    await this.store.initialize();
    this.started = true;
  }

  allows(): boolean {
    return this.started;
  }

  async availableForRequests(): Promise<boolean> {
    return this.started && (await this.store.available().catch(() => false));
  }

  async reconcile(): Promise<void> {
    try {
      await this.store.reconcile();
    } catch {
      throw new GenerationError("STORAGE_UNAVAILABLE");
    }
  }

  async begin(body: unknown, identity: SessionIdentity, key: unknown) {
    if (!this.started) throw new GenerationError("GENERATION_UNAVAILABLE");
    await this.reconcile();
    const invocationId = randomUUID();
    let claim: ExecutionClaim | undefined;
    let lost = false;
    const owned = (runId?: string) => {
      if (lost || !claim || (runId !== undefined && claim.runId !== runId)) {
        throw new GenerationError("STORAGE_UNAVAILABLE");
      }
      return claim;
    };
    const fixture = new RequestExecutionFixture(
      this.delayMs,
      async () => {
        try {
          return await this.store.grantDispatch(owned());
        } catch {
          // A failed or unacknowledged grant never dispatches. Recovery inspects committed state.
          lost = true;
          session.cancel("stream_cleanup");
          return false;
        }
      },
      () => session.cancel("client_request"),
    );
    const engine = new GenerationEngine(
      fixture,
      syntheticCatalog.catalog,
      // PostgreSQL is the sole reservation authority for this invocation.
      { reserve: () => () => undefined },
      this.limits,
      generationDiagnostics,
    );
    const repository = new PrismaConversationRepository(
      this.client,
      async (tx, acceptingOwner, submission) => {
        if (acceptingOwner) {
          if (acceptingOwner !== identity.principalId || !submission)
            throw new GenerationError("GENERATION_UNAVAILABLE");
          await this.store.checkAdmission(
            tx,
            identity,
            this.limits,
            this.dailyLimit,
            submission,
          );
        } else {
          await this.store.assertOwned(tx, owned());
        }
      },
      {
        transaction: requestTransaction,
        reserve: async (tx, runId) => {
          claim = await this.store.reserve(
            tx,
            identity,
            invocationId,
            runId,
            this.limits.overallTimeoutMs,
          );
        },
        settle: (tx, record) =>
          this.store.finish(
            tx,
            owned(record.runId),
            record,
            fixture.confirmedStopped,
          ),
        verifyWrite: (tx) => this.store.verifyWrite(tx, owned()),
      },
    );
    const generation = new PersistentGeneration(
      repository,
      engine,
      this.limits,
      true,
    );
    const { session, persistence } = await generation.begin(
      body,
      identity.principalId,
      key,
    );
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let renewing: Promise<void> | undefined;
    const schedule = () => {
      if (
        stopped ||
        lost ||
        (session.status !== "pending" && session.status !== "running")
      )
        return;
      timer = setTimeout(() => {
        renewing = Promise.resolve()
          .then(() => this.store.renew(owned()))
          .then((outcome) => {
            if (outcome === "cancelled") session.cancel("client_request");
            if (outcome === "session_invalid")
              session.cancel("session_invalid");
            if (outcome === "active") schedule();
          })
          .catch(() => {
            lost = true;
            session.cancel("stream_cleanup");
          });
      }, renewalIntervalMs);
      timer.unref();
    };
    schedule();
    return {
      session,
      persistence,
      cleanup: async () => {
        stopped = true;
        clearTimeout(timer);
        session.cancel("stream_cleanup");
        await renewing;
        await fixture.settleGrant();
      },
    };
  }

  async cancel(
    ownerId: string,
    runId: string,
    sessionId: string,
  ): Promise<void> {
    await this.reconcile();
    try {
      await this.store.cancel({ id: sessionId, principalId: ownerId }, runId);
    } catch {
      throw new GenerationError("STORAGE_UNAVAILABLE");
    }
  }

  revokeSessions(): void {
    // Each active invocation rechecks the durable session.
  }

  drain(): void {
    this.started = false;
  }

  async close(): Promise<void> {
    this.drain();
  }
}
