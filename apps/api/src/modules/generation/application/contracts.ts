export type MessageRole = "user" | "assistant";
export interface GenerationMessage {
  readonly role: MessageRole;
  readonly content: string;
}

export interface GenerationRequest {
  readonly modelId: string;
  readonly messages: readonly GenerationMessage[];
}

export interface ModelCapabilities {
  readonly streaming: boolean;
  readonly inputModalities: readonly ("text" | "image")[];
  readonly thinking:
    | { readonly kind: "unverified" }
    | { readonly kind: "toggle"; readonly values: readonly string[] }
    | { readonly kind: "effort"; readonly values: readonly string[] };
}

export interface ModelCatalog {
  get(modelId: string): ModelCapabilities | undefined;
}

export type ProviderEvent =
  | { readonly type: "text_delta"; readonly text: string }
  | {
      readonly type: "usage";
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly totalTokens?: number;
    };

export interface AIProvider {
  readonly id: string;
  stream(
    input: GenerationRequest & { readonly signal: AbortSignal },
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
  | {
      readonly type: "usage";
      readonly runId: string;
      readonly sequence: number;
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly totalTokens?: number;
    }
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
        | "STORAGE_UNAVAILABLE"
        | "GENERATION_FAILED";
    };

export interface GenerationObserver {
  record(entry: {
    runId: string;
    providerId?: string;
    status: string;
    durationMs: number;
  }): void;
}

export interface RunAdmission {
  reserve(principal: string, key: string, fingerprint: string): () => void;
}
