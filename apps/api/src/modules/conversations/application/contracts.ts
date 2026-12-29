import type { ImageSummary, PromptImage } from "./image-policy.js";
import type {
  GenerationMessage,
  TokenUsage,
} from "../../generation/application/contracts.js";
import type { ReasoningEffort } from "../../generation/domain/reasoning.js";

export interface ConversationSummary {
  id: string;
  title: string;
  lastActivityAt: string;
  pinnedAt?: string;
}

export type ConversationUpdate = { title: string } | { pinned: boolean };

export interface StoredMessage {
  id: string;
  sequence: number;
  role: "user" | "assistant";
  content: string;
  status: "completed" | "streaming" | "interrupted" | "failed";
  errorCode?: string;
  inherited?: boolean;
  modelId?: string;
  images?: ImageSummary[];
  firstTextLatencyMs?: number;
  totalDurationMs?: number;
  reasoningEffort?: ReasoningEffort;
  usage?: TokenUsage;
}

export interface AcceptedRun {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
}

export interface RegenerationTarget {
  userMessageId: string;
  userSequence: number;
  content: string;
  hasImages?: boolean;
}

export interface ForkPrompt {
  readonly conversationId: string;
  readonly messageId: string;
  readonly maxMessages: number;
}

export interface ContextTurn {
  readonly question: string;
  readonly answer: string;
  readonly imageSizes: readonly number[];
}

/** Project a contiguous suffix before fetching eligible attachment bytes. */
export type ContextSelection = (turns: readonly ContextTurn[]) => {
  first: number;
  includeImages: boolean;
  imageNotices?: ReadonlySet<number>;
};

export interface TerminalRecord {
  runId: string;
  status: "COMPLETED" | "CANCELLED" | "FAILED" | "TIMED_OUT";
  content: string;
  safeErrorCode?: string;
  firstTextLatencyMs?: number;
  totalDurationMs: number;
  usage?: TokenUsage;
}

export type RunCheckpoint = Pick<
  TerminalRecord,
  "runId" | "content" | "firstTextLatencyMs" | "usage"
>;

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
    beforeUserSequence?: number,
    recordImageLoad?: (durationMs: number) => void,
    selectContext?: ContextSelection,
  ): Promise<GenerationMessage[] | null>;
  regenerationTarget(
    ownerId: string,
    conversationId: string,
    assistantMessageId: string,
  ): Promise<RegenerationTarget | null>;
  regenerationImages?(
    ownerId: string,
    messageId: string,
  ): Promise<PromptImage[]>;
  resolveImages?(
    ownerId: string,
    ids: readonly string[],
    sourceMessageId?: string,
  ): Promise<PromptImage[]>;
  forkContext?(
    ownerId: string,
    source: ForkPrompt,
    recordImageLoad?: (durationMs: number) => void,
    selectContext?: ContextSelection,
  ): Promise<GenerationMessage[]>;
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
    regenerateAssistantId?: string;
    fork?: ForkPrompt;
    attachmentIds?: readonly string[];
  }): Promise<AcceptedRun>;
  markRunning(runId: string): Promise<void>;
  finish(record: TerminalRecord): Promise<boolean | "CANCELLED">;
  checkpoint?(record: RunCheckpoint): Promise<void>;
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
