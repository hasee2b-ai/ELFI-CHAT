import type { PromptImage } from "../../conversations/application/image-policy.js";
import type {
  ReasoningCapability,
  ReasoningEffort,
} from "../domain/reasoning.js";

export type MessageRole = "user" | "assistant";
export interface GenerationMessage {
  readonly role: MessageRole;
  readonly content: string;
  readonly images?: readonly PromptImage[];
}

export interface GenerationRequest {
  readonly modelId: string;
  readonly reasoningEffort?: ReasoningEffort;
  readonly messages: readonly GenerationMessage[];
}

export interface SystemMessage {
  readonly role: "system";
  readonly content: string;
}

export type ProviderFinishReason =
  "stop" | "length" | "content_filter" | "tool_calls" | "unknown";
export type ProviderFailureStage =
  | "dispatch"
  | "invalid_response"
  | "transport"
  | "frame"
  | "json"
  | "payload"
  | "model_mismatch"
  | "missing_done";
export type ProviderDiagnostic =
  | {
      readonly type: "dispatch";
      readonly requestBytes: number;
      readonly serializationMs: number;
    }
  | { readonly type: "headers"; readonly status: number }
  | { readonly type: "valid_frame" | "reasoning_progress" | "terminal" }
  | { readonly type: "finish_reason"; readonly reason: ProviderFinishReason }
  | { readonly type: "failure"; readonly stage: ProviderFailureStage };

export interface ProviderRequest extends Omit<GenerationRequest, "messages"> {
  readonly reportDiagnostic?: (diagnostic: ProviderDiagnostic) => void;
  readonly messages: readonly [SystemMessage, ...GenerationMessage[]];
}

export interface ModelCapabilities {
  readonly streaming: boolean;
  readonly contextWindowTokens?: number;
  readonly inputModalities: readonly ("text" | "image")[];
  readonly thinking: ReasoningCapability;
}

export interface PublicModel {
  readonly description?: string;
  readonly liveVerified?: boolean;
  readonly imageInput?: boolean;
  readonly id: string;
  readonly name: string;
  readonly preview: boolean;
  readonly thinking: ReasoningCapability;
}

export interface ModelCatalog {
  get(modelId: string): ModelCapabilities | undefined;
}

export interface TokenUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly totalTokens?: number;
  readonly reasoningTokens?: number;
  readonly cachedTokens?: number;
}

export type ProviderEvent =
  | { readonly type: "progress" }
  | { readonly type: "text_delta"; readonly text: string }
  | ({
      readonly type: "usage";
    } & TokenUsage);

export interface AIProvider {
  readonly id: string;
  outputTokenBudget?(modelId: string, effort?: ReasoningEffort): number;
  stream(
    input: ProviderRequest & { readonly signal: AbortSignal },
  ): AsyncIterable<unknown>;
}

export type GenerationEvent =
  | {
      readonly type: "run.started";
      readonly runId: string;
      readonly sequence: number;
      readonly conversationId?: string;
      readonly userMessageId?: string;
      readonly assistantMessageId?: string;
    }
  | {
      readonly type: "message.delta";
      readonly runId: string;
      readonly sequence: number;
      readonly content: string;
    }
  | ({
      readonly type: "usage";
      readonly runId: string;
      readonly sequence: number;
    } & TokenUsage)
  | {
      readonly type: "run.completed" | "run.cancelled";
      readonly runId: string;
      readonly sequence: number;
    }
  | {
      readonly type: "run.failed";
      readonly runId: string;
      readonly sequence: number;
      readonly code:
        | "PROVIDER_UNAVAILABLE"
        | "PROVIDER_AUTH_FAILED"
        | "PROVIDER_ACCESS_DENIED"
        | "PROVIDER_RATE_LIMITED"
        | "PROVIDER_TIMEOUT"
        | "PROVIDER_REQUEST_REJECTED"
        | "PROVIDER_STREAM_INVALID"
        | "OUTPUT_LIMIT_REACHED"
        | "CONTENT_FILTERED"
        | "UNSUPPORTED_TOOL_CALL"
        | "NO_ANSWER"
        | "STORAGE_UNAVAILABLE"
        | "GENERATION_FAILED";
    };

export type CancellationSource =
  | "transport"
  | "client_request"
  | "session_invalid"
  | "executor_shutdown"
  | "admission_failed"
  | "stream_cleanup";

export interface GenerationObserver {
  record(entry: {
    runId: string;
    providerId?: string;
    modelId: string;
    status: string;
    durationMs: number;
    reasoningEffort?: ReasoningEffort;
    providerHttpStatus?: number;
    failureCode?: string;
    cancellationSource?: CancellationSource;
    imageCount: number;
    timeoutCategory?: "overall_deadline" | "upstream_stall";
    stallTimeoutMs: number;
    overallTimeoutMs: number;
    providerEventCount: number;
    progressEventCount: number;
    answerTextObserved: boolean;
    timingsMs: Readonly<
      Partial<
        Record<
          | "context"
          | "imageLoading"
          | "acceptance"
          | "serialization"
          | "dispatch"
          | "headers"
          | "firstValidFrame"
          | "firstReasoningProgress"
          | "firstAnswer"
          | "providerTerminal"
          | "durableWrite",
          number
        >
      >
    >;
    requestBytes?: number;
    finishReason?: ProviderFinishReason;
    providerFailureStage?: ProviderFailureStage;
    persistence?: "saved" | "failed";
  }): void;
}

export interface RunAdmission {
  /** Release a reservation, or discard it if durable acceptance did not occur. */
  reserve(
    principal: string,
    key: string,
    fingerprint: string,
  ): (accepted?: boolean) => void;
}
