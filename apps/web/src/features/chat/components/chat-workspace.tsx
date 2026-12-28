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
import { useImageDraft } from "./chat-images";
import type { ChatImage } from "../types";
import { MessageComposer } from "./message-composer";
import { MessageTranscript } from "./message-transcript";
import { useTranscriptScroll } from "./use-transcript-scroll";
import { WorkspaceChatPlaceholder } from "../../../components/workspace-loading";

export function ChatWorkspace({
  service,
  models,
  onModelPreference,
  resetVersion,
  conversationId,
  restoredMessages,
  onConversationAccepted,
  onBusyChange,
  onGenerationSettled,
  hasOlder = false,
  olderLoading = false,
  onLoadOlder,
  regenerationEnabled = false,
  loading = false,
  loadFailure,
}: {
  service?: ChatService;
  models?: readonly ChatModel[];
  onModelPreference?: (modelId: string) => Promise<void>;
  resetVersion: number;
  conversationId?: string;
  restoredMessages?: readonly ChatMessage[];
  onConversationAccepted?: (id: string, forked?: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  onGenerationSettled?: () => void;
  hasOlder?: boolean;
  olderLoading?: boolean;
  onLoadOlder?: () => void;
  regenerationEnabled?: boolean;
  loading?: boolean;
  loadFailure?: { message: string; retry: () => void };
}) {
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [generation, setGeneration] = useState<GenerationState>({
    status: "idle",
  });
  const pending = useRef(false);
  const activeAbort = useRef<AbortController | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string>();
  const preferenceWrite = useRef(Promise.resolve());
  const [reasoningAnnouncement, setReasoningAnnouncement] = useState("");
  const [modelPreferenceError, setModelPreferenceError] = useState("");
  const effectiveModelId = models?.length
    ? models.some((model) => model.id === selectedModelId)
      ? selectedModelId
      : (models.find((model) => model.preferred)?.id ?? models[0].id)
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
  function chooseModel(id: string) {
    const model = models?.find((candidate) => candidate.id === id);
    if (!model || id === effectiveModelId) return;
    const compatible =
      model.thinking.kind === "effort" &&
      reasoningEffort &&
      model.thinking.values.includes(reasoningEffort);
    const fallback =
      model.thinking.kind === "effort" ? model.thinking.default : undefined;
    if (!compatible) setPreferredEffort(fallback);
    setReasoningAnnouncement(
      !compatible && fallback ? `Reasoning changed to ${fallback}.` : "",
    );
    setModelPreferenceError("");
    if (model.imageInput)
      setGeneration((current) =>
        current.status === "failed" &&
        current.code === "IMAGE_INPUT_UNAVAILABLE"
          ? { status: "idle" }
          : current,
      );
    setSelectedModelId(id);
    if (onModelPreference) {
      preferenceWrite.current = preferenceWrite.current
        .then(() => onModelPreference(id))
        .catch(() => {
          setModelPreferenceError("Model preference could not be saved.");
        });
    }
  }
  const visibleMessages = messages.length ? messages : (restoredMessages ?? []);
  const {
    viewport,
    content,
    showJump,
    followLatest,
    pauseFollowing,
    trackScroll,
  } = useTranscriptScroll(
    visibleMessages.length > 0 && !loading && !loadFailure,
  );
  const previousReset = useRef(resetVersion);
  const latestMessage = messages.at(-1);
  const busy =
    generation.status === "submitting" ||
    generation.status === "streaming" ||
    generation.status === "cancelling";
  const regenerateAssistantId =
    regenerationEnabled &&
    service &&
    effectiveModelId &&
    conversationId &&
    !busy &&
    latestMessage?.role === "assistant" &&
    latestMessage.status !== "streaming"
      ? latestMessage.storedId
      : undefined;

  useEffect(() => {
    if (restoredMessages && !pending.current) {
      setMessages((current) => {
        const latest = current.at(-1);
        // A fork read can arrive before the server persists a local stop.
        return restoredMessages.map((message) =>
          message.status === "streaming" &&
          latest?.role === "assistant" &&
          latest.status !== "streaming" &&
          latest.storedId &&
          latest.storedId === message.storedId
            ? latest
            : message,
        );
      });
      setGeneration({ status: "idle" });
    }
  }, [restoredMessages]);

  useEffect(() => {
    if (previousReset.current === resetVersion) return;
    previousReset.current = resetVersion;
    if (!pending.current) {
      followLatest();
      setMessages([]);
      setGeneration({ status: "idle" });
    }
  }, [resetVersion, followLatest]);

  const imageDraft = useImageDraft();
  const imageInput = Boolean(
    models?.find((model) => model.id === effectiveModelId)?.imageInput,
  );

  async function submit(
    targetId?: string,
    edit?: {
      id: string;
      text: string;
      images: ChatImage[];
      accepted: () => void;
    },
  ) {
    if (
      !service ||
      pending.current ||
      (!edit &&
        !targetId &&
        (imageDraft.uploading || (!imageInput && imageDraft.items.length))) ||
      (edit
        ? !regenerationEnabled ||
          !conversationId ||
          !effectiveModelId ||
          !edit.text.trim()
        : targetId
          ? targetId !== regenerateAssistantId
          : !draft.trim())
    )
      return;
    const text = edit?.text ?? (targetId ? "" : draft);
    const images = edit?.images ?? (targetId ? [] : imageDraft.images);
    if (images.length && !imageInput) return;
    pending.current = true;
    onBusyChange?.(true);
    followLatest();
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
    const newAttempt: ChatMessage[] = [
      ...(targetId
        ? []
        : [
            {
              id: messageId,
              role: "user",
              content: text,
              ...(images.length ? { images } : {}),
              status: "completed",
            } as const,
          ]),
      {
        id: assistantId,
        role: "assistant",
        modelId: effectiveModelId,
        reasoningEffort,
        content: "",
        status: "streaming",
        timing: { startedAt },
      },
    ];
    if (!edit) setMessages((current) => [...current, ...newAttempt]);
    if (!targetId && !edit) setDraft("");

    setGeneration({ status: "submitting", messageId: assistantId });
    try {
      await service.submit(
        text,
        (event) => {
          if (event.type === "accepted") {
            if (edit && !event.conversationId) return;
            accepted = true;
            if (edit) edit.accepted();
            else if (!targetId && images.length) imageDraft.reset(true);
            if (event.conversationId)
              onConversationAccepted?.(event.conversationId, Boolean(edit));
            const storedId = event.assistantMessageId;
            const storedUserId = event.userMessageId;
            if (storedId || storedUserId)
              setMessages((current) =>
                (edit ? newAttempt : current).map((item) =>
                  item.id === messageId && item.role === "user" && storedUserId
                    ? { ...item, storedId: storedUserId }
                    : item.id === assistantId && item.role === "assistant"
                      ? { ...item, storedId }
                      : item,
                ),
              );
            return;
          }
          if (event.type === "usage") {
            setMessages((current) =>
              current.map((item) =>
                item.id === assistantId && item.role === "assistant"
                  ? {
                      ...item,
                      usage: {
                        reasoningTokens: event.reasoningTokens,
                        cachedTokens: event.cachedTokens,
                        inputTokens: event.inputTokens,
                        outputTokens: event.outputTokens,
                        totalTokens: event.totalTokens,
                      },
                    }
                  : item,
              ),
            );
            return;
          }
          if (event.type === "delta") {
            if (!event.content) return;
            accepted = true;
            if (event.content.trim()) firstTextSeconds ??= elapsedSeconds();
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
              ...(targetId ? { regenerateAssistantId: targetId } : {}),
              ...(edit ? { editUserMessageId: edit.id } : {}),
              ...(images.length
                ? { attachmentIds: images.map((image) => image.id) }
                : {}),
              messages:
                targetId || edit
                  ? []
                  : [...history, { role: "user", content: text }],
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
        if (!targetId && !edit) setDraft((current) => current || text);
        setGeneration({
          status: "failed",
          messageId: targetId ? assistantId : messageId,
          code: error instanceof ChatServiceFailure ? error.code : undefined,
          reason: edit
            ? `${reason.endsWith(".") ? reason : `${reason}.`} Your edit was kept.`
            : targetId
              ? reason
              : `${reason.endsWith(".") ? reason : `${reason}.`} Your draft was kept.`,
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

  if (loading || loadFailure)
    return (
      <WorkspaceChatPlaceholder
        status={
          conversationId
            ? "Restoring your conversation…"
            : "Loading your workspace…"
        }
        failure={
          loadFailure && (
            <>
              <p role="alert">{loadFailure.message}</p>
              <button type="button" onClick={loadFailure.retry}>
                Try again
              </button>
            </>
          )
        }
      />
    );

  return (
    <div
      className={`chat-workspace ${visibleMessages.length || conversationId ? "chat-active" : "chat-empty"}`}
    >
      {visibleMessages.length ? (
        <>
          <div
            className="transcript-scroll"
            ref={viewport}
            role="region"
            aria-label="Conversation transcript"
            tabIndex={0}
            onScroll={trackScroll}
          >
            <div ref={content}>
              {hasOlder && (
                <button
                  type="button"
                  className="load-older"
                  disabled={olderLoading}
                  onClick={() => {
                    pauseFollowing();
                    onLoadOlder?.();
                  }}
                >
                  {olderLoading
                    ? "Loading earlier messages…"
                    : "Load earlier messages"}
                </button>
              )}
              <MessageTranscript
                messages={visibleMessages}
                busy={busy}
                imageInput={imageInput}
                models={models}
                onEdit={
                  regenerationEnabled &&
                  service &&
                  effectiveModelId &&
                  conversationId
                    ? (id, text, images, accepted) =>
                        submit(undefined, { id, text, images, accepted })
                    : undefined
                }
                {...(regenerateAssistantId
                  ? {
                      onRegenerate: () => {
                        void submit(regenerateAssistantId);
                      },
                    }
                  : {})}
              />
            </div>
          </div>
          <div className="transcript-jump-slot">
            <button
              type="button"
              className="transcript-jump"
              aria-label="Scroll to bottom"
              aria-hidden={!showJump}
              title="Scroll to bottom"
              data-visible={showJump}
              inert={!showJump}
              onClick={() => {
                viewport.current?.focus({ preventScroll: true });
                followLatest();
              }}
            >
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 5v14m-5-5 5 5 5-5" />
              </svg>
            </button>
          </div>
        </>
      ) : conversationId ? (
        <div className="chat-welcome">
          <p>No messages in this conversation yet.</p>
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
        imageDraft={
          models?.some((model) => model.imageInput) ? imageDraft : undefined
        }
        imageInput={imageInput}
        available={Boolean(service)}
        models={models}
        selectedModelId={effectiveModelId}
        onModelChange={chooseModel}
        reasoningAnnouncement={reasoningAnnouncement}
        modelPreferenceError={modelPreferenceError}
        reasoning={
          thinking?.kind === "effort" && reasoningEffort !== undefined
            ? {
                values: thinking.values,
                value: reasoningEffort,
                onChange: (effort) => {
                  setPreferredEffort(effort);
                  setReasoningAnnouncement("");
                },
              }
            : undefined
        }
        onStop={stop}
        busy={busy}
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
    </div>
  );
}
