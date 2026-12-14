"use client";

import { useEffect, useState } from "react";
import { ChatWorkspace } from "./chat-workspace";
import {
  loadLocalModels,
  localSessionActive,
  LocalChatService,
  unlockLocalSession,
} from "../services/local-chat-service";
import type { ChatModel } from "../types";

const service = new LocalChatService();

/** This component is bundled only when the local development flag is set. */
export function LocalInferenceWorkspace({
  resetVersion,
}: {
  resetVersion: number;
}) {
  const [state, setState] = useState<"checking" | "locked" | "ready">(
    "checking",
  );
  const [models, setModels] = useState<ChatModel[]>([]);
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void (async () => {
      const session = await localSessionActive();
      if (!active) return;
      if (!session) {
        setState("locked");
        return;
      }
      try {
        const available = await loadLocalModels();
        if (active) {
          setModels(available);
          setState(available.length ? "ready" : "locked");
        }
      } catch {
        if (active) setState("locked");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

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
              <p>For this device only. Conversations are not saved yet.</p>
              {error && <p role="alert">{error}</p>}
            </form>
          )}
        </div>
      )}
      <ChatWorkspace
        resetVersion={resetVersion}
        service={state === "ready" ? service : undefined}
        models={state === "ready" ? models : undefined}
      />
    </div>
  );
}
