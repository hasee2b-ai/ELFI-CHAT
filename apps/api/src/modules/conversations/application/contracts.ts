import type { GenerationMessage } from "../../generation/application/contracts.js";
import type { ReasoningEffort } from "../../generation/domain/reasoning.js";

export interface ConversationSummary {
  id: string;
  title: string;
  lastActivityAt: string;
}

export interface StoredMessage {
  id: string;
  sequence: number;
  role: "user" | "assistant";
  content: string;
  status: "completed" | "streaming" | "interrupted" | "failed";
  errorCode?: string;
  firstTextLatencyMs?: number;
  totalDurationMs?: number;
  reasoningEffort?: ReasoningEffort;
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
}

export interface AcceptedRun {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
}

export interface TerminalRecord {
  runId: string;
  status: "COMPLETED" | "CANCELLED" | "FAILED" | "TIMED_OUT";
  content: string;
  safeErrorCode?: string;
  firstTextLatencyMs?: number;
  totalDurationMs: number;
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
}

/** Application boundary; Prisma types remain in the infrastructure adapter. */
export interface ConversationRepository {
  ensureLocalPrincipal(ownerId: string): Promise<void>;
  list(
    ownerId: string,
    limit: number,
    cursor?: string,
  ): Promise<{ items: ConversationSummary[]; nextCursor?: string }>;
  get(
    ownerId: string,
    conversationId: string,
    limit: number,
    before?: number,
  ): Promise<{
    conversation: ConversationSummary;
    messages: StoredMessage[];
    nextBefore?: number;
  } | null>;
  completedContext(
    ownerId: string,
    conversationId: string,
    maxMessages: number,
  ): Promise<GenerationMessage[] | null>;
  findIdempotency(
    ownerId: string,
    key: string,
  ): Promise<{ requestHash: string } | null>;
  accept(input: {
    ownerId: string;
    conversationId?: string;
    modelId: string;
    reasoningEffort?: ReasoningEffort;
    text: string;
    key: string;
    requestHash: string;
    runId: string;
  }): Promise<AcceptedRun>;
  markRunning(runId: string): Promise<void>;
  finish(record: TerminalRecord): Promise<boolean>;
  recoverInterrupted(ownerId: string, limit: number): Promise<number>;
  close(): Promise<void>;
}

export class PersistenceError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "CONFLICT" | "CONTEXT_LIMIT" | "UNAVAILABLE",
  ) {
    super(code);
  }
}
