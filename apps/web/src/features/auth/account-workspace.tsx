"use client";

import { useEffect, useRef, useState } from "react";
import { WorkspaceShell } from "../../components/workspace-shell";
import { accountPost, announceAccountChange, parseSession } from "./client";
import type { AccountSession } from "./client";

export function AccountWorkspace({ session }: { session: AccountSession }) {
  const content = useRef<HTMLDivElement>(null);
  const latestSession = useRef(session);
  const closing = useRef(false);
  const logoutPending = useRef(false);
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
      const signal = AbortSignal.timeout(4000);
      try {
        const response = renew
          ? await accountPost("/v1/auth/session/renew", {}, signal)
          : await fetch("/v1/auth/session", { cache: "no-store", signal });
        if (!live || closing.current) return;
        const current = response.ok
          ? parseSession(await response.json())
          : undefined;
        if (!current || current.email !== session.email) {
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
        if (live) signedOut();
      } finally {
        pending = false;
      }
    }

    const recheck = () => {
      shield();
      if (!document.hidden) void verify();
    };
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
    window.addEventListener("pageshow", recheck);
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
      window.removeEventListener("pageshow", recheck);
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
    <div ref={content} className="account-workspace">
      <WorkspaceShell
        authenticated
        accountEmail={session.email}
        onLogout={() => {
          void signOut();
        }}
      />
    </div>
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
