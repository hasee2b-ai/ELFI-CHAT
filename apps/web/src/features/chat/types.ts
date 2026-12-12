export type MessageStatus =
  "completed" | "streaming" | "interrupted" | "failed";

export type ChatMessage =
  | { id: string; role: "user"; content: string; status: "completed" }
  | { id: string; role: "assistant"; content: string; status: MessageStatus };

export type GenerationState =
  | { status: "idle" }
  | { status: "submitting" | "streaming" | "cancelling"; messageId: string }
  | { status: "completed" | "cancelled"; messageId: string }
  | { status: "failed"; messageId: string; reason: string };

export type ChatEvent =
  | { type: "delta"; messageId: string; content: string }
  | { type: "completed"; messageId: string }
  | { type: "interrupted" | "failed"; messageId: string; reason: string };

/** Future application boundary. Never pass provider wire formats into components. */
export interface ChatService {
  submit(text: string, onEvent: (event: ChatEvent) => void): Promise<void>;
}
