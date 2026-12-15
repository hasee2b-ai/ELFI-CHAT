"use client";

import { useEffect, useRef, useState } from "react";
import { ChatServiceFailure } from "../types";
import type { ReasoningEffort } from "../reasoning";
import type {
  ChatMessage,
  ChatModel,
  ChatService,
  GenerationState,
} from "../types";
import { MessageComposer } from "./message-composer";
import { MessageTranscript } from "./message-transcript";

export function ChatWorkspace({
  service,
  models,
  resetVersion,
  conversationId,
  restoredMessages,
  onConversationAccepted,
  onBusyChange,
  onGenerationSettled,
  hasOlder = false,
  olderLoading = false,
  onLoadOlder,
}: {
  service?: ChatService;
  models?: readonly ChatModel[];
  resetVersion: number;
  conversationId?: string;
  restoredMessages?: readonly ChatMessage[];
  onConversationAccepted?: (id: string) => void;
  onBusyChange?: (busy: boolean) => void;
  onGenerationSettled?: () => void;
  hasOlder?: boolean;
  olderLoading?: boolean;
  onLoadOlder?: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [generation, setGeneration] = useState<GenerationState>({
    status: "idle",
  });
  const [usage, setUsage] = useState<{
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  }>();
  const pending = useRef(false);
  const activeAbort = useRef<AbortController | null>(null);
  const [selectedModelId, setSelectedModelId] = useState(models?.[0]?.id);
  const effectiveModelId = models?.length
    ? models.some((model) => model.id === selectedModelId)
      ? selectedModelId
      : models[0].id
    : undefined;
  const thinking = models?.find(
    (model) => model.id === effectiveModelId,
  )?.thinking;
  const [preferredEffort, setPreferredEffort] = useState<ReasoningEffort>();
  const reasoningEffort =
    thinking?.kind === "effort"
      ? preferredEffort !== undefined &&
        thinking.values.includes(preferredEffort)
        ? preferredEffort
        : thinking.default
      : undefined;
  const transcriptScroll = useRef<HTMLDivElement>(null);
  const followTranscript = useRef(true);
  const previousReset = useRef(resetVersion);

  useEffect(() => {
    if (restoredMessages && !pending.current) {
      setMessages([...restoredMessages]);
      setGeneration({ status: "idle" });
      setUsage(undefined);
    }
  }, [restoredMessages]);

  useEffect(() => {
    if (previousReset.current === resetVersion) return;
    previousReset.current = resetVersion;
    if (!pending.current) {
      setMessages([]);
      setGeneration({ status: "idle" });
      setUsage(undefined);
    }
  }, [resetVersion]);

  useEffect(() => {
    const element = transcriptScroll.current;
    if (element && followTranscript.current)
      element.scrollTop = element.scrollHeight;
  }, [messages]);

  async function submit() {
    if (!service || pending.current || !draft.trim()) return;
    pending.current = true;
    onBusyChange?.(true);
    followTranscript.current = true;
    const text = draft;
    const messageId = crypto.randomUUID();
    const assistantId = crypto.randomUUID();
    const startedAt = performance.now();
    const elapsedSeconds = () =>
      Math.max(0, (performance.now() - startedAt) / 1000);
    const abort = new AbortController();
    activeAbort.current = abort;
    let accepted = false;
    let terminalReceived = false;
    let firstTextSeconds: number | undefined;
    const history = messages
      .filter((item) => item.status === "completed")
      .map((item) => ({ role: item.role, content: item.content }));
    setMessages((current) => [
      ...current,
      { id: messageId, role: "user", content: text, status: "completed" },
      {
        id: assistantId,
        role: "assistant",
        reasoningEffort,
        content: "",
        status: "streaming",
        timing: { startedAt },
      },
    ]);
    setDraft("");
    setUsage(undefined);
    setGeneration({ status: "submitting", messageId: assistantId });
    try {
      await service.submit(
        text,
        (event) => {
          if (event.type === "accepted") {
            accepted = true;
            if (event.conversationId)
              onConversationAccepted?.(event.conversationId);
            return;
          }
          if (event.type === "usage") {
            setUsage({
              inputTokens: event.inputTokens,
              outputTokens: event.outputTokens,
              totalTokens: event.totalTokens,
            });
            return;
          }
          if (event.type === "delta") {
            if (!event.content) return;
            accepted = true;
            firstTextSeconds ??= elapsedSeconds();
            setGeneration({ status: "streaming", messageId: assistantId });
            setMessages((current) => {
              return current.map((item) =>
                item.id === assistantId && item.role === "assistant"
                  ? {
                      ...item,
                      content: item.content + event.content,
                      timing: {
                        startedAt,
                        firstTextSeconds,
                      },
                    }
                  : item,
              );
            });
          } else {
            accepted = true;
            terminalReceived = true;
            const status =
              event.type === "completed"
                ? "completed"
                : event.type === "interrupted"
                  ? "interrupted"
                  : "failed";
            setMessages((current) =>
              current.map((item) =>
                item.id === assistantId && item.role === "assistant"
                  ? {
                      ...item,
                      status,
                      ...(event.type === "failed"
                        ? { errorReason: event.reason }
                        : {}),
                      timing: {
                        startedAt,
                        firstTextSeconds,
                        totalSeconds: elapsedSeconds(),
                      },
                    }
                  : item,
              ),
            );
            setGeneration(
              event.type === "completed"
                ? { status: "completed", messageId: assistantId }
                : event.type === "interrupted"
                  ? { status: "cancelled", messageId: assistantId }
                  : {
                      status: "failed",
                      messageId: assistantId,
                      reason: event.reason,
                    },
            );
          }
        },
        effectiveModelId
          ? {
              modelId: effectiveModelId,
              reasoningEffort,
              ...(conversationId ? { conversationId } : {}),
              messages: [...history, { role: "user", content: text }],
              signal: abort.signal,
            }
          : undefined,
      );
      if (!terminalReceived)
        throw new ChatServiceFailure("Response ended unexpectedly.");
    } catch (error: unknown) {
      if (terminalReceived) return;
      if (abort.signal.aborted) {
        setMessages((current) =>
          current.map((item) =>
            item.id === assistantId && item.role === "assistant"
              ? {
                  ...item,
                  status: "interrupted",
                  timing: {
                    startedAt,
                    firstTextSeconds,
                    totalSeconds: elapsedSeconds(),
                  },
                }
              : item,
          ),
        );
        setGeneration({ status: "cancelled", messageId: assistantId });
        return;
      }
      const reason =
        error instanceof ChatServiceFailure
          ? error.message
          : "Response could not be completed";
      if (!accepted) {
        setMessages((current) =>
          current.filter(
            (item) => item.id !== messageId && item.id !== assistantId,
          ),
        );
        setDraft((current) => current || text);
        setGeneration({
          status: "failed",
          messageId,
          reason: `${reason.endsWith(".") ? reason : `${reason}.`} Your draft was kept.`,
        });
        return;
      }
      setMessages((current) =>
        current.map((item) =>
          item.id === assistantId && item.role === "assistant"
            ? {
                ...item,
                status: "failed",
                errorReason: reason,
                timing: {
                  startedAt,
                  firstTextSeconds,
                  totalSeconds: elapsedSeconds(),
                },
              }
            : item,
        ),
      );
      setGeneration({ status: "failed", messageId: assistantId, reason });
    } finally {
      pending.current = false;
      activeAbort.current = null;
      onBusyChange?.(false);
      if (accepted) onGenerationSettled?.();
    }
  }

  function stop() {
    if (
      !pending.current ||
      !activeAbort.current ||
      activeAbort.current.signal.aborted
    )
      return;
    setGeneration((current) =>
      current.status === "submitting" || current.status === "streaming"
        ? { status: "cancelling", messageId: current.messageId }
        : current,
    );
    activeAbort.current.abort();
  }

  return (
    <div
      className={`chat-workspace ${messages.length ? "chat-active" : "chat-empty"}`}
    >
      {messages.length ? (
        <div
          className="transcript-scroll"
          ref={transcriptScroll}
          onScroll={(event) => {
            const element = event.currentTarget;
            followTranscript.current =
              element.scrollHeight - element.scrollTop - element.clientHeight <
              80;
          }}
        >
          {hasOlder && (
            <button
              type="button"
              className="load-older"
              disabled={olderLoading}
              onClick={() => {
                followTranscript.current = false;
                onLoadOlder?.();
              }}
            >
              {olderLoading
                ? "Loading earlier messages…"
                : "Load earlier messages"}
            </button>
          )}
          <MessageTranscript messages={messages} />
        </div>
      ) : (
        <div className="chat-welcome">
          <svg className="welcome-mark" viewBox="0 0 32 32" aria-hidden="true">
            <path d="M4 5h24M4 16h17M4 27h24M4 5v22" />
            <path d="M23 16h5" className="brand-mark-accent" />
          </svg>
          <h1>Make room for curiosity.</h1>
          <p>A clear space for the questions worth asking.</p>
        </div>
      )}
      <MessageComposer
        value={draft}
        onChange={setDraft}
        onSubmit={() => {
          void submit();
        }}
        available={Boolean(service)}
        models={models}
        selectedModelId={effectiveModelId}
        onModelChange={setSelectedModelId}
        reasoning={
          thinking?.kind === "effort" && reasoningEffort !== undefined
            ? {
                values: thinking.values,
                value: reasoningEffort,
                onChange: setPreferredEffort,
              }
            : undefined
        }
        onStop={stop}
        busy={
          generation.status === "submitting" ||
          generation.status === "streaming" ||
          generation.status === "cancelling"
        }
      />
      {generation.status === "failed" &&
        !messages.some(
          (message) =>
            message.role === "assistant" &&
            message.id === generation.messageId &&
            message.errorReason,
        ) && (
          <p className="chat-error" role="alert">
            {generation.reason}
          </p>
        )}
      {usage &&
        (usage.inputTokens !== undefined ||
          usage.outputTokens !== undefined ||
          usage.totalTokens !== undefined) && (
          <p className="chat-usage">
            {usage.inputTokens !== undefined
              ? `${usage.inputTokens} input tokens`
              : "Input usage unavailable"}
            {" · "}
            {usage.outputTokens !== undefined
              ? `${usage.outputTokens} output tokens`
              : "Output usage unavailable"}
            {usage.totalTokens !== undefined
              ? ` · ${usage.totalTokens} total tokens`
              : ""}
          </p>
        )}
    </div>
  );
}
