"use client";

import { useEffect, useRef, useState } from "react";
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
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [restored, setRestored] = useState<ChatMessage[]>();
  const [restoreError, setRestoreError] = useState("");
  const [olderCursor, setOlderCursor] = useState<number>();
  const [olderLoading, setOlderLoading] = useState(false);
  const loadedConversation = useRef<string | undefined>(undefined);
  const fetcher = authenticated ? authenticatedFetch : undefined;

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
        const available = await loadLocalModels(fetcher);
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
  }, [authenticated, fetcher, onReady]);

  useEffect(() => {
    if (state !== "ready") return;
    if (!conversationId) {
      loadedConversation.current = undefined;
      let active = true;
      queueMicrotask(() => {
        if (active) {
          setRestored(undefined);
          setOlderCursor(undefined);
        }
      });
      return () => {
        active = false;
      };
    }
    if (busy || loadedConversation.current === conversationId) return;
    loadedConversation.current = conversationId;
    let active = true;
    void loadLocalConversation(conversationId, undefined, fetcher)
      .then((result) => {
        if (!active) return;
        setRestoreError("");
        setRestored(result.messages.map(toChatMessage));
        setOlderCursor(result.nextBefore);
        if (result.conversation) onRestoredTitle(result.conversation);
      })
      .catch((error: unknown) => {
        if (active) {
          loadedConversation.current = undefined;
          setRestored(undefined);
          if (authenticated && error instanceof MissingConversation) {
            setRestoreError("");
            onMissing();
          } else {
            setRestoreError("Conversation could not be restored.");
          }
        }
      });
    return () => {
      active = false;
    };
  }, [
    state,
    conversationId,
    busy,
    resetVersion,
    fetcher,
    authenticated,
    onMissing,
    onRestoredTitle,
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
      {state !== "ready" && (
        <div className="local-access-panel">
          {state === "checking" ? (
            <p role="status">
              {authenticated
                ? "Loading your workspace…"
                : "Checking protected local access…"}
            </p>
          ) : authenticated ? (
            <p role="alert">Workspace access is temporarily unavailable.</p>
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
        conversationId={state === "ready" ? conversationId : undefined}
        restoredMessages={conversationId ? restored : undefined}
        onConversationAccepted={(id, forked) => {
          loadedConversation.current = forked ? undefined : id;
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
      {conversationId && restoreError && (
        <p className="chat-error" role="alert">
          {restoreError}
        </p>
      )}
    </div>
  );
}
