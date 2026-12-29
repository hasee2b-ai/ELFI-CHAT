"use client";

import { useEffect, useRef, useState } from "react";
import { WorkspaceShell } from "../../components/workspace-shell";
import { WorkspaceLoading } from "../../components/workspace-loading";
import { accountPost, announceAccountChange, parseSession } from "./client";
import type { AccountSession } from "./client";
import { ChunkedImageUploads } from "../chat/components/chat-images";

export function AccountWorkspace({
  session,
  initialConversationId,
  chunkedUploads = false,
}: {
  session: AccountSession;
  initialConversationId?: string;
  chunkedUploads?: boolean;
}) {
  const content = useRef<HTMLDivElement>(null);
  const latestSession = useRef(session);
  const closing = useRef(false);
  const logoutPending = useRef(false);
  const retrySession = useRef<() => void>(undefined);
  const [sessionFailed, setSessionFailed] = useState(false);
  const [logout, setLogout] = useState<"idle" | "working" | "failed">("idle");

  useEffect(() => {
    let pending = false;
    let renewalAt = 0;
    let live = true;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const surface = content.current;
    const shield = () => {
      surface?.setAttribute("inert", "");
      surface?.setAttribute("data-shielded", "true");
    };
    const signedOut = () => {
      shield();
      if (!closing.current) window.location.replace("/login?expired=1");
    };
    const sessionUnavailable = () => {
      shield();
      setSessionFailed(true);
    };
    function scheduleExpiry() {
      clearTimeout(expiry);
      const current = latestSession.current;
      expiry = setTimeout(
        () => {
          shield();
          void verify();
        },
        Math.max(
          0,
          Math.min(
            Date.parse(current.idleExpiresAt),
            Date.parse(current.absoluteExpiresAt),
          ) - Date.now(),
        ),
      );
    }
    async function verify(renew = false) {
      if (pending || closing.current) return;
      pending = true;
      setSessionFailed(false);
      const signal = AbortSignal.timeout(4000);
      try {
        const response = renew
          ? await accountPost("/v1/auth/session/renew", {}, signal)
          : await fetch("/v1/auth/session", { cache: "no-store", signal });
        if (!live || closing.current) return;
        if (response.status === 401) {
          signedOut();
          return;
        }
        const current = response.ok
          ? parseSession(await response.json())
          : undefined;
        if (!live || closing.current) return;
        if (!current) {
          sessionUnavailable();
          return;
        }
        if (current.email !== session.email) {
          signedOut();
          return;
        }
        latestSession.current = current;
        if (!document.hidden) {
          surface?.removeAttribute("data-shielded");
          surface?.removeAttribute("inert");
        }
        scheduleExpiry();
      } catch {
        if (live && !closing.current) sessionUnavailable();
      } finally {
        pending = false;
      }
    }

    const recheck = () => {
      shield();
      if (!document.hidden) void verify();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) recheck();
    };
    retrySession.current = recheck;
    const activity = () => {
      if (
        Date.now() < renewalAt ||
        pending ||
        document.hidden ||
        closing.current
      )
        return;
      renewalAt = Date.now() + 5 * 60_000;
      void verify(true);
    };
    const channel =
      typeof BroadcastChannel === "undefined"
        ? undefined
        : new BroadcastChannel("elfi-account");
    channel?.addEventListener("message", recheck);
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("pagehide", shield);
    window.addEventListener("elfi-session-ended", signedOut);
    surface?.addEventListener("pointerdown", activity);
    surface?.addEventListener("keydown", activity);
    const poll = setInterval(() => {
      if (!document.hidden) void verify();
    }, 30_000);
    scheduleExpiry();
    return () => {
      live = false;
      clearTimeout(expiry);
      clearInterval(poll);
      channel?.close();
      document.removeEventListener("visibilitychange", recheck);
      retrySession.current = undefined;
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("pagehide", shield);
      window.removeEventListener("elfi-session-ended", signedOut);
      surface?.removeEventListener("pointerdown", activity);
      surface?.removeEventListener("keydown", activity);
    };
  }, [session.email]);

  async function signOut() {
    if (logoutPending.current) return;
    logoutPending.current = true;
    closing.current = true;
    setLogout("working");
    try {
      const response = await accountPost(
        "/v1/auth/logout",
        {},
        AbortSignal.timeout(5000),
      );
      if (!response.ok && response.status !== 401)
        throw new Error("Logout unavailable");
      announceAccountChange();
      window.location.replace("/login");
    } catch {
      logoutPending.current = false;
      setLogout("failed");
    }
  }

  return logout === "idle" ? (
    <>
      <div ref={content} className="account-workspace">
        <ChunkedImageUploads.Provider value={chunkedUploads}>
          <WorkspaceShell
            authenticated
            initialConversationId={initialConversationId}
            accountEmail={session.email}
            onLogout={() => {
              void signOut();
            }}
          />
        </ChunkedImageUploads.Provider>
      </div>
      <div className="account-session-placeholder">
        <WorkspaceLoading
          failure={
            sessionFailed && (
              <>
                <p role="alert">Your session could not be checked.</p>
                <button type="button" onClick={() => retrySession.current?.()}>
                  Try again
                </button>
              </>
            )
          }
        />
      </div>
    </>
  ) : (
    <main className="auth-page">
      <section className="auth-panel">
        <h1>Signing out</h1>
        {logout === "failed" ? (
          <>
            <p role="alert">
              Sign-out could not be confirmed. Your workspace is hidden.
            </p>
            <button
              className="auth-primary"
              onClick={() => {
                void signOut();
              }}
            >
              Retry sign-out
            </button>
          </>
        ) : (
          <p role="status">Ending your session…</p>
        )}
      </section>
    </main>
  );
}
