import type { ChatMessage } from "../types";
import { AssistantMarkdown } from "./assistant-markdown";

export function MessageTranscript({
  messages,
}: {
  messages: readonly ChatMessage[];
}) {
  return (
    <div
      className="transcript"
      role="log"
      aria-label="Conversation messages"
      aria-live="polite"
      aria-relevant="additions"
    >
      {messages.map((message) => (
        <article className={`message message-${message.role}`} key={message.id}>
          <div className="message-label">
            {message.role === "user" ? "You" : "ELFI CHAT"}
          </div>
          {message.role === "user" ? (
            <p className="user-content">{message.content}</p>
          ) : (
            <>
              <AssistantMarkdown content={message.content} />
              {message.status !== "completed" && (
                <span className="message-status">
                  {message.status === "streaming"
                    ? "Responding…"
                    : message.status === "interrupted"
                      ? "Response interrupted"
                      : "Response unavailable"}
                </span>
              )}
            </>
          )}
        </article>
      ))}
    </div>
  );
}
