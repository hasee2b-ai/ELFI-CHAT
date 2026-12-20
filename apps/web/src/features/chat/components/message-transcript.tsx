import type { ChatImage, ChatMessage, ChatModel } from "../types";
import { AssistantMarkdown } from "./assistant-markdown";
import { AssistantMessageActions } from "./assistant-message-actions";
import { LatticeLoader, formatLatticeDuration } from "./lattice-loader";
import { EditableUserMessage } from "./editable-user-message";

export function MessageTranscript({
  messages,
  onRegenerate,
  onEdit,
  imageInput,
  models,
  busy = false,
}: {
  messages: readonly ChatMessage[];
  onRegenerate?: () => void;
  onEdit?: (
    id: string,
    text: string,
    images: ChatImage[],
    accepted: () => void,
  ) => Promise<void>;
  imageInput?: boolean;
  models?: readonly ChatModel[];
  busy?: boolean;
}) {
  return (
    <div
      className="transcript"
      role="log"
      aria-label="Conversation messages"
      aria-live="off"
    >
      {messages.map((message, index) => (
        <article className={`message message-${message.role}`} key={message.id}>
          <div className="message-label">
            {message.role === "user" ? "You" : "ELFI CHAT"}
          </div>
          {message.role === "user" ? (
            <EditableUserMessage
              text={message.content}
              images={message.images}
              imageInput={imageInput}
              busy={busy}
              onEdit={
                onEdit && message.storedId
                  ? (text, images, accepted) =>
                      onEdit(
                        message.storedId ?? message.id,
                        text,
                        images,
                        accepted,
                      )
                  : undefined
              }
            />
          ) : (
            <>
              {message.modelId && (
                <p className="message-status">
                  {models?.find((model) => model.id === message.modelId)
                    ?.name ?? message.modelId}
                </p>
              )}
              {message.inherited && (
                <p className="message-status">Earlier answer</p>
              )}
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
                </div>
              )}
              {message.content && (
                <AssistantMarkdown content={message.content} />
              )}
              {message.status !== "streaming" &&
                (message.content.trim().length > 0 ||
                  (onRegenerate && index === messages.length - 1)) && (
                  <AssistantMessageActions
                    content={message.content}
                    onRegenerate={
                      index === messages.length - 1 ? onRegenerate : undefined
                    }
                  />
                )}
              {message.errorReason && (
                <p className="message-error" role="alert">
                  {message.errorReason}
                </p>
              )}
              {message.status !== "streaming" &&
                (message.usage ||
                  message.timing?.totalSeconds !== undefined ||
                  message.reasoningEffort) && (
                  <details className="response-details">
                    <summary>Response details</summary>
                    <ul>
                      {message.reasoningEffort && (
                        <li>
                          Reasoning setting:{" "}
                          {message.reasoningEffort === "none"
                            ? "Instant"
                            : message.reasoningEffort}
                        </li>
                      )}
                      {message.timing?.firstTextSeconds !== undefined && (
                        <li>
                          First answer text{" "}
                          {formatLatticeDuration(
                            message.timing.firstTextSeconds,
                          )}
                        </li>
                      )}
                      {message.timing?.totalSeconds !== undefined && (
                        <li>
                          Total response{" "}
                          {formatLatticeDuration(message.timing.totalSeconds)}
                        </li>
                      )}
                      {message.usage?.inputTokens !== undefined && (
                        <li>{message.usage.inputTokens} input tokens</li>
                      )}
                      {message.usage?.outputTokens !== undefined && (
                        <li>{message.usage.outputTokens} output tokens</li>
                      )}
                      {message.usage?.totalTokens !== undefined && (
                        <li>{message.usage.totalTokens} total tokens</li>
                      )}
                      {message.usage?.reasoningTokens !== undefined && (
                        <li>
                          {message.usage.reasoningTokens} reasoning tokens
                          included in output
                        </li>
                      )}
                      {message.usage?.cachedTokens !== undefined && (
                        <li>
                          {message.usage.cachedTokens} cached tokens included in
                          input
                        </li>
                      )}
                    </ul>
                  </details>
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
