"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Brand } from "../../components/workspace-shell";
import { AppearanceControl } from "../../components/appearance-control";
import type { Theme } from "../../components/appearance-control";
import { accountPost, announceAccountChange } from "./client";

const validationMessages: Readonly<Record<string, string>> = {
  INVALID_EMAIL: "Enter a valid email address.",
  INVALID_PASSWORD: "Use 15 to 128 characters and at most 512 UTF-8 bytes.",
  WEAK_PASSWORD: "Choose a less common password.",
};

const registrationPresentationMs = 2500;

function finishRegistrationPresentation(started: number, signal: AbortSignal) {
  const remaining = registrationPresentationMs - (performance.now() - started);
  if (remaining <= 0 || signal.aborted) return;
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, remaining);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export function AuthForm({
  register,
  registration,
  expired,
  returnPath,
}: {
  register?: boolean;
  registration?: boolean;
  expired?: boolean;
  returnPath?: string;
}) {
  const [theme, setTheme] = useState<Theme>("system");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const submission = useRef<AbortController | null>(null);
  useEffect(() => {
    let mounted = true;
    const abortSubmission = () => submission.current?.abort();
    const restoreForm = (event: PageTransitionEvent) => {
      if (!event.persisted || !submission.current?.signal.aborted) return;
      submission.current = null;
      setBusy(false);
    };
    window.addEventListener("pagehide", abortSubmission);
    window.addEventListener("pageshow", restoreForm);
    queueMicrotask(() => {
      if (!mounted) return;
      const current = document.documentElement.dataset.theme;
      if (current === "dark" || current === "light") setTheme(current);
    });
    return () => {
      mounted = false;
      window.removeEventListener("pagehide", abortSubmission);
      window.removeEventListener("pageshow", restoreForm);
      abortSubmission();
    };
  }, []);

  function changeTheme(next: Theme) {
    setTheme(next);
    try {
      if (next === "system") localStorage.removeItem("elfi-theme");
      else localStorage.setItem("elfi-theme", next);
    } catch {
      // Apply the current view even when storage is unavailable.
    }
    if (next === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next;
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submission.current) return;
    const form = event.currentTarget;
    const inputs = new FormData(form);
    const password = String(inputs.get("password") ?? "");
    if (register && password !== inputs.get("confirmation")) {
      setMessage("The passwords do not match.");
      return;
    }
    setMessage("");
    const controller = new AbortController();
    submission.current = controller;
    setBusy(true);
    const started = performance.now();
    let navigating = false;
    try {
      const result = await accountPost(
        register ? "/v1/auth/register" : "/v1/auth/login",
        { email: String(inputs.get("email") ?? ""), password },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (register ? result.status === 202 : result.ok) {
        if (register)
          await finishRegistrationPresentation(started, controller.signal);
        if (controller.signal.aborted) return;
        form.reset();
        if (!register) announceAccountChange();
        window.location.replace(register ? "/login" : (returnPath ?? "/app"));
        navigating = true;
        return;
      }
      const error: unknown = await result.json().catch(() => undefined);
      if (controller.signal.aborted) return;
      const code =
        error &&
        typeof error === "object" &&
        "error" in error &&
        error.error &&
        typeof error.error === "object" &&
        "code" in error.error
          ? error.error.code
          : undefined;
      setMessage(
        result.status === 401
          ? "Email or password is incorrect."
          : result.status === 429
            ? "Too many attempts. Try again later."
            : typeof code === "string" &&
                Object.hasOwn(validationMessages, code)
              ? (validationMessages[code] ?? "Please check your details.")
              : "Account access is temporarily unavailable.",
      );
    } catch {
      if (!controller.signal.aborted)
        setMessage("Account access is temporarily unavailable.");
    } finally {
      if (!controller.signal.aborted && !navigating) {
        submission.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <main className="auth-page">
      <header className="auth-header">
        <Brand />
        <AppearanceControl theme={theme} onChange={changeTheme} />
      </header>
      <div className="auth-content">
        <section className="auth-panel" aria-labelledby="auth-title">
          <h1 id="auth-title">
            {register ? "Create your account" : "Welcome back"}
          </h1>
          <p className="auth-description">
            {register
              ? "Set up a private workspace for your conversations."
              : "Sign in to your ELFI CHAT workspace."}
          </p>
          {expired && (
            <p role="status" className="auth-notice">
              Your session expired. Sign in to continue.
            </p>
          )}
          <span className="sr-only" role="status">
            {busy && (register ? "Creating account..." : "Signing in…")}
          </span>
          <form
            className="auth-form"
            onSubmit={(event) => {
              void submit(event);
            }}
            aria-busy={busy}
          >
            <label htmlFor="account-email">Email address</label>
            <input
              id="account-email"
              type="email"
              name="email"
              autoComplete="username"
              maxLength={254}
              required
            />
            <label htmlFor="account-password">Password</label>
            <div className="auth-password-row">
              <input
                id="account-password"
                name="password"
                type={visible ? "text" : "password"}
                autoComplete={register ? "new-password" : "current-password"}
                maxLength={512}
                aria-describedby={register ? "password-guidance" : undefined}
                required
              />
              <button
                type="button"
                className="auth-text-button"
                onClick={() => setVisible(!visible)}
              >
                {visible ? "Hide" : "Show"}
                <span className="sr-only"> password</span>
              </button>
            </div>
            {register && (
              <>
                <p id="password-guidance" className="auth-field-note">
                  Use at least 15 characters. A passphrase is welcome.
                </p>
                <label htmlFor="account-confirmation">Confirm password</label>
                <input
                  id="account-confirmation"
                  name="confirmation"
                  type={visible ? "text" : "password"}
                  autoComplete="new-password"
                  maxLength={512}
                  required
                />
              </>
            )}
            {message && (
              <p className="auth-error" role="alert">
                {message}
              </p>
            )}
            <button type="submit" className="auth-primary" disabled={busy}>
              {busy && register && (
                <span className="auth-spinner" aria-hidden="true" />
              )}
              {busy
                ? register
                  ? "Creating account..."
                  : "Signing in…"
                : register
                  ? "Create account"
                  : "Sign in"}
            </button>
          </form>
          {(register || registration) && (
            <div className="auth-footer">
              {register ? (
                <Link href="/login">Back to sign in</Link>
              ) : (
                <Link href="/register">Create an account</Link>
              )}
            </div>
          )}
          <button
            className="system-appearance"
            type="button"
            aria-pressed={theme === "system"}
            onClick={() => changeTheme("system")}
          >
            System appearance
          </button>
        </section>
      </div>
    </main>
  );
}
