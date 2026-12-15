import type { ChatMessage } from "../types";
import { AssistantMarkdown } from "./assistant-markdown";
import { LatticeLoader, formatLatticeDuration } from "./lattice-loader";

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
      aria-live="off"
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
              {message.timing && (
                <div className="generation-indicator">
                  <LatticeLoader
                    status={
                      message.status === "interrupted"
                        ? "cancelled"
                        : message.status === "failed"
                          ? "error"
                          : message.status === "streaming" &&
                              message.timing.firstTextSeconds === undefined
                            ? "working"
                            : "done"
                    }
                    startedAt={message.timing.startedAt}
                    doneLabel={
                      message.timing.firstTextSeconds === undefined
                        ? "Completed in"
                        : "Responded in"
                    }
                    elapsed={
                      message.status === "interrupted" ||
                      message.status === "failed"
                        ? message.timing.totalSeconds
                        : (message.timing.firstTextSeconds ??
                          message.timing.totalSeconds)
                    }
                  />
                  {message.status === "completed" &&
                    message.timing.totalSeconds !== undefined && (
                      <span className="generation-total">
                        Total response{" "}
                        {formatLatticeDuration(message.timing.totalSeconds)}
                      </span>
                    )}
                </div>
              )}
              {message.content && (
                <AssistantMarkdown content={message.content} />
              )}
              {message.errorReason && (
                <p className="message-error" role="alert">
                  {message.errorReason}
                </p>
              )}
              {message.usage && (
                <p className="message-usage">
                  {message.usage.inputTokens !== undefined
                    ? `${message.usage.inputTokens} input tokens`
                    : "Input usage unavailable"}
                  {" · "}
                  {message.usage.outputTokens !== undefined
                    ? `${message.usage.outputTokens} output tokens`
                    : "Output usage unavailable"}
                </p>
              )}
              {!message.timing && message.status !== "completed" && (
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
