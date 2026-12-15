import type { ReasoningEffort, ThinkingCapability } from "./reasoning";

export type MessageStatus =
  "completed" | "streaming" | "interrupted" | "failed";

/** Browser-local monotonic durations; not provider-reported reasoning time. */
export interface GenerationTiming {
  readonly startedAt?: number;
  readonly firstTextSeconds?: number;
  readonly totalSeconds?: number;
}

export type ChatMessage =
  | { id: string; role: "user"; content: string; status: "completed" }
  | {
      id: string;
      role: "assistant";
      content: string;
      status: MessageStatus;
      timing?: GenerationTiming;
      reasoningEffort?: ReasoningEffort;
      errorReason?: string;
      usage?: {
        inputTokens?: number;
        outputTokens?: number;
        totalTokens?: number;
      };
    };

export type GenerationState =
  | { status: "idle" }
  | { status: "submitting" | "streaming" | "cancelling"; messageId: string }
  | { status: "completed" | "cancelled"; messageId: string }
  | { status: "failed"; messageId: string; reason: string };

export type ChatEvent =
  | {
      type: "accepted";
      conversationId?: string;
      userMessageId?: string;
      assistantMessageId?: string;
    }
  | { type: "delta"; messageId: string; content: string }
  | {
      type: "usage";
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    }
  | { type: "completed"; messageId: string }
  | { type: "interrupted" | "failed"; messageId: string; reason: string };

/** Future application boundary. Never pass provider wire formats into components. */
export interface ChatService {
  submit(
    text: string,
    onEvent: (event: ChatEvent) => void,
    options?: ChatSubmitOptions,
  ): Promise<void>;
}

export interface ChatSubmitOptions {
  readonly modelId: string;
  readonly reasoningEffort?: ReasoningEffort;
  readonly conversationId?: string;
  readonly messages: readonly {
    readonly role: "user" | "assistant";
    readonly content: string;
  }[];
  readonly signal: AbortSignal;
}

export interface ChatModel {
  readonly id: string;
  readonly name: string;
  readonly preview: boolean;
  readonly thinking: ThinkingCapability;
}

/** Product-safe transport errors only; never include upstream response text. */
export class ChatServiceFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChatServiceFailure";
  }
}
