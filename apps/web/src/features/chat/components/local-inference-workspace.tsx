"use client";

import { useEffect, useState } from "react";
import { ChatWorkspace } from "./chat-workspace";
import {
  loadLocalModels,
  loadLocalConversation,
  localSessionActive,
  LocalChatService,
  MissingConversation,
  unlockLocalSession,
  safeStreamFailure,
} from "../services/local-chat-service";
import type { LocalStoredMessage } from "../services/local-chat-service";
import type { ChatMessage, ChatModel } from "../types";
import { authenticatedFetch } from "../../auth/client";

const service = new LocalChatService();
const authenticatedService = new LocalChatService(authenticatedFetch, true);

async function saveAccountModel(modelId: string) {
  const response = await authenticatedFetch(
    "http://127.0.0.1:4000/local/models/preference",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ modelId }),
    },
  );
  if (!response.ok) throw new Error("Model preference could not be saved.");
}

function toChatMessage(message: LocalStoredMessage): ChatMessage {
  if (message.role === "user")
    return {
      id: message.id,
      role: "user",
      storedId: message.id,
      content: message.content,
      status: "completed",
      images: message.images,
    };
  return {
    id: message.id,
    role: "assistant",
    storedId: message.id,
    inherited: message.inherited,
    modelId: message.modelId,
    content: message.content,
    status: message.status,
    ...(message.errorCode
      ? {
          errorReason:
            message.errorCode === "PROCESS_INTERRUPTED"
              ? "Previous generation was interrupted."
              : safeStreamFailure(message.errorCode),
        }
      : {}),
    ...(message.firstTextLatencyMs !== undefined ||
    message.totalDurationMs !== undefined
      ? {
          timing: {
            ...(message.firstTextLatencyMs === undefined
              ? {}
              : { firstTextSeconds: message.firstTextLatencyMs / 1000 }),
            ...(message.totalDurationMs === undefined
              ? {}
              : { totalSeconds: message.totalDurationMs / 1000 }),
          },
        }
      : {}),
    ...(message.usage ? { usage: message.usage } : {}),
    ...(message.reasoningEffort
      ? { reasoningEffort: message.reasoningEffort }
      : {}),
  };
}

/** This component is bundled only when the local development flag is set. */
export function LocalInferenceWorkspace({
  authenticated = false,
  resetVersion,
  conversationId,
  busy,
  historyPending = false,
  retryHistory,
  onReady,
  onAccepted,
  onBusyChange,
  onGenerationSettled,
  onRestoredTitle,
  onMissing,
}: {
  authenticated?: boolean;
  resetVersion: number;
  conversationId?: string;
  busy: boolean;
  historyPending?: boolean;
  retryHistory?: () => void;
  onReady: () => void;
  onAccepted: (id: string) => void;
  onBusyChange: (busy: boolean) => void;
  onGenerationSettled: () => void;
  onRestoredTitle: (summary: { id: string; title: string }) => void;
  onMissing: () => void;
}) {
  const [state, setState] = useState<"checking" | "locked" | "ready">(
    "checking",
  );
  const [models, setModels] = useState<ChatModel[]>([]);
  const [modelAttempt, setModelAttempt] = useState(0);
  const [transcriptAttempt, setTranscriptAttempt] = useState(0);
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [restored, setRestored] = useState<ChatMessage[]>();
  const [restoreError, setRestoreError] = useState("");
  const [olderCursor, setOlderCursor] = useState<number>();
  const [olderLoading, setOlderLoading] = useState(false);
  const [transcript, setTranscript] = useState<{
    id: string;
    resetVersion: number;
    status: "ready" | "error";
  }>();
  const fetcher = authenticated ? authenticatedFetch : undefined;
  const canRestore = authenticated || state === "ready";
  const transcriptStatus =
    transcript?.id === conversationId &&
    transcript?.resetVersion === resetVersion
      ? transcript.status
      : undefined;

  useEffect(() => {
    let active = true;
    void (async () => {
      const session = authenticated || (await localSessionActive());
      if (!active) return;
      if (!session) {
        setState("locked");
        return;
      }
      try {
        const available = await loadLocalModels(
          fetcher,
          authenticated ? AbortSignal.timeout(8_000) : undefined,
        );
        if (active) {
          setModels(available);
          setState(authenticated || available.length ? "ready" : "locked");
          if (authenticated || available.length) onReady();
        }
      } catch {
        if (active) setState("locked");
      }
    })();
    return () => {
      active = false;
    };
  }, [authenticated, fetcher, modelAttempt, onReady]);

  useEffect(() => {
    if (!canRestore) return;
    if (!conversationId) {
      let active = true;
      queueMicrotask(() => {
        if (active) {
          setRestored(undefined);
          setTranscript(undefined);
          setOlderCursor(undefined);
        }
      });
      return () => {
        active = false;
      };
    }
    if (busy || transcriptStatus) return;
    let active = true;
    void loadLocalConversation(
      conversationId,
      undefined,
      fetcher,
      authenticated ? AbortSignal.timeout(8_000) : undefined,
    )
      .then((result) => {
        if (!active) return;
        setRestoreError("");
        setRestored(result.messages.map(toChatMessage));
        setTranscript({ id: conversationId, resetVersion, status: "ready" });
        setOlderCursor(result.nextBefore);
        onRestoredTitle(
          result.conversation ?? { id: conversationId, title: "Conversation" },
        );
      })
      .catch((error: unknown) => {
        if (active) {
          setRestored(undefined);
          if (authenticated && error instanceof MissingConversation) {
            setRestoreError("");
            onMissing();
          } else {
            setTranscript({
              id: conversationId,
              resetVersion,
              status: "error",
            });
            onRestoredTitle({ id: conversationId, title: "Conversation" });
            setRestoreError("Conversation could not be restored.");
          }
        }
      });
    return () => {
      active = false;
    };
  }, [
    canRestore,
    conversationId,
    busy,
    resetVersion,
    fetcher,
    authenticated,
    onMissing,
    onRestoredTitle,
    transcriptAttempt,
    transcriptStatus,
  ]);

  async function loadEarlier() {
    if (!conversationId || olderCursor === undefined || olderLoading) return;
    setOlderLoading(true);
    try {
      const page = await loadLocalConversation(
        conversationId,
        olderCursor,
        fetcher,
      );
      setRestored((current) => [
        ...page.messages.map(toChatMessage),
        ...(current ?? []),
      ]);
      setOlderCursor(page.nextBefore);
    } catch {
      setRestoreError("Earlier messages could not be loaded.");
    } finally {
      setOlderLoading(false);
    }
  }

  const loading =
    authenticated &&
    (state === "checking" ||
      (!conversationId && historyPending) ||
      (Boolean(conversationId) && !busy && !transcriptStatus));
  const failure =
    authenticated && state === "locked"
      ? {
          message: "Model availability could not be checked.",
          retry: () => {
            setState("checking");
            setModelAttempt((attempt) => attempt + 1);
          },
        }
      : authenticated && transcriptStatus === "error"
        ? {
            message: "Conversation could not be restored.",
            retry: () => {
              setTranscript(undefined);
              setTranscriptAttempt((attempt) => attempt + 1);
            },
          }
        : !conversationId && retryHistory
          ? {
              message: "Conversation history is unavailable.",
              retry: retryHistory,
            }
          : undefined;

  async function unlock(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!secret) return;
    const entered = secret;
    setSecret("");
    setError("");
    try {
      await unlockLocalSession(entered);
      const available = await loadLocalModels();
      if (!available.length) throw new Error("No configured model");
      setModels(available);
      setState("ready");
      onReady();
    } catch {
      setError(
        "Local access is unavailable. Check the local server and access secret.",
      );
    }
  }

  return (
    <div className="local-inference-workspace">
      {!authenticated && state !== "ready" && (
        <div className="local-access-panel">
          {state === "checking" ? (
            <p role="status">Checking protected local access…</p>
          ) : (
            <form
              onSubmit={(event) => {
                void unlock(event);
              }}
            >
              <label htmlFor="local-access-secret">Local access secret</label>
              <div className="local-access-row">
                <input
                  id="local-access-secret"
                  type="password"
                  autoComplete="off"
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                />
                <button type="submit" disabled={!secret}>
                  Unlock
                </button>
              </div>
              <p>
                For this device only. Protected conversations are saved locally.
              </p>
              {error && <p role="alert">{error}</p>}
            </form>
          )}
        </div>
      )}
      <ChatWorkspace
        loading={loading}
        loadFailure={failure}
        resetVersion={resetVersion}
        service={
          state === "ready" && (!authenticated || models.length)
            ? authenticated
              ? authenticatedService
              : service
            : undefined
        }
        models={state === "ready" ? models : undefined}
        onModelPreference={authenticated ? saveAccountModel : undefined}
        regenerationEnabled={authenticated}
        conversationId={canRestore ? conversationId : undefined}
        restoredMessages={
          conversationId && transcriptStatus === "ready" ? restored : undefined
        }
        onConversationAccepted={(id, forked) => {
          setTranscript(
            forked ? undefined : { id, resetVersion, status: "ready" },
          );
          if (forked) {
            setRestored(undefined);
            setOlderCursor(undefined);
          }
          onAccepted(id);
        }}
        onBusyChange={onBusyChange}
        onGenerationSettled={onGenerationSettled}
        hasOlder={olderCursor !== undefined && Boolean(conversationId)}
        olderLoading={olderLoading}
        onLoadOlder={() => {
          void loadEarlier();
        }}
      />
      {conversationId && restoreError && !loading && !failure && (
        <p className="chat-error" role="alert">
          {restoreError}
        </p>
      )}
    </div>
  );
}
