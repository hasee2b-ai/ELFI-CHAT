import type { PersistentGeneration } from "../../conversations/application/persistent-generation.js";
import type { GenerationLimits } from "../../generation/application/validation.js";
import type { SessionIdentity } from "./authentication.js";

export type GenerationInvocation = Awaited<
  ReturnType<PersistentGeneration["begin"]>
> & {
  cleanup(): void | Promise<void>;
};

export interface AuthenticatedExecutor {
  readonly limits: GenerationLimits;
  start(): Promise<void>;
  drain(): void;
  close(): Promise<void>;
  allows(principalId: string): boolean;
  availableForRequests?(): Promise<boolean>;
  begin(
    body: unknown,
    identity: SessionIdentity,
    key: unknown,
  ): Promise<GenerationInvocation>;
  cancel(
    ownerId: string,
    runId: string,
    sessionId: string,
  ): void | Promise<void>;
  reconcile?(): Promise<void>;
  revokeSessions(ids: string[]): void;
}
