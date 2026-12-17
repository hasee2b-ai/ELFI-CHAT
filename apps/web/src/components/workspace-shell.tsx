"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChatWorkspace } from "../features/chat/components/chat-workspace";
import { LocalInferenceWorkspace } from "../features/chat/components/local-inference-workspace";
import { loadLocalConversations } from "../features/chat/services/local-chat-service";
import type { LocalConversationSummary } from "../features/chat/services/local-chat-service";
import { AppearanceControl } from "./appearance-control";
import type { Theme } from "./appearance-control";
import { authenticatedFetch } from "../features/auth/client";
import { AccountMenu } from "../features/auth/account-menu";

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand" aria-label="ELFI CHAT">
      <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
        <path d="M4 5h24M4 16h17M4 27h24M4 5v22" />
        <path className="brand-mark-accent" d="M23 16h5" />
      </svg>
      {!compact && (
        <span className="brand-name">
          ELFI <strong>CHAT</strong>
        </span>
      )}
    </span>
  );
}

export function WorkspaceShell({
  authenticated = false,
  accountEmail,
  onLogout,
}: {
  authenticated?: boolean;
  accountEmail?: string;
  onLogout?: () => void;
} = {}) {
  const localEnabled =
    authenticated || process.env.NEXT_PUBLIC_ELFI_LOCAL_INFERENCE === "true";
  const historyFetch = authenticated ? authenticatedFetch : undefined;
  const [theme, setTheme] = useState<Theme>("system");
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [interactive, setInteractive] = useState(false);
  const [resetVersion, setResetVersion] = useState(0);
  const [historyState, setHistoryState] = useState<
    "idle" | "loading" | "ready" | "error"
  >("idle");
  const [conversations, setConversations] = useState<
    LocalConversationSummary[]
  >([]);
  const [historyCursor, setHistoryCursor] = useState<string>();
  const [selectedConversationId, setSelectedConversationId] =
    useState<string>();
  const [generationBusy, setGenerationBusy] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);
  const focusComposerOnClose = useRef(false);

  const refreshHistory = useCallback(async () => {
    setHistoryState("loading");
    try {
      const page = await loadLocalConversations(undefined, historyFetch);
      setConversations(page.items);
      setHistoryCursor(page.nextCursor);
      setHistoryState("ready");
    } catch {
      setHistoryState("error");
    }
  }, [historyFetch]);
  async function loadMoreHistory() {
    if (!historyCursor || historyState === "loading") return;
    setHistoryState("loading");
    try {
      const page = await loadLocalConversations(historyCursor, historyFetch);
      setConversations((current) => [...current, ...page.items]);
      setHistoryCursor(page.nextCursor);
      setHistoryState("ready");
    } catch {
      setHistoryState("error");
    }
  }
  const handleLocalReady = useCallback(() => {
    void refreshHistory();
  }, [refreshHistory]);
  const handleConversationAccepted = useCallback((id: string) => {
    setSelectedConversationId(id);
    window.history.replaceState(
      null,
      "",
      `?conversation=${encodeURIComponent(id)}`,
    );
  }, []);

  useEffect(() => {
    if (!localEnabled) return;
    let active = true;
    queueMicrotask(() => {
      const id = new URLSearchParams(window.location.search).get(
        "conversation",
      );
      if (active && id && /^[0-9a-f-]{36}$/i.test(id))
        setSelectedConversationId(id);
    });
    return () => {
      active = false;
    };
  }, [localEnabled]);

  function selectConversation(id: string) {
    if (generationBusy) return;
    setSelectedConversationId(id);
    setResetVersion((current) => current + 1);
    window.history.replaceState(
      null,
      "",
      `?conversation=${encodeURIComponent(id)}`,
    );
    if (navigationOpen) setNavigationOpen(false);
  }

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setInteractive(true);
      try {
        const stored = localStorage.getItem("elfi-theme");
        if (stored === "light" || stored === "dark") setTheme(stored);
      } catch {
        /* System preference remains available when storage is blocked. */
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!navigationOpen) {
      if (wasOpen.current) {
        wasOpen.current = false;
        const focusComposer = focusComposerOnClose.current;
        focusComposerOnClose.current = false;
        const frame = requestAnimationFrame(() =>
          focusComposer
            ? document.getElementById("chat-draft")?.focus()
            : menuButton.current?.focus(),
        );
        return () => cancelAnimationFrame(frame);
      }
      return;
    }
    wasOpen.current = true;
    const frame = requestAnimationFrame(() => closeButton.current?.focus());
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setNavigationOpen(false);
      }
      if (event.key !== "Tab") return;
      const controls = drawer.current?.querySelectorAll<HTMLElement>(
        "button:not([disabled]), select:not([disabled])",
      );
      if (!controls?.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKey);
    };
  }, [navigationOpen]);

  function closeNavigation() {
    setNavigationOpen(false);
  }
  function newChat() {
    if (generationBusy) return;
    setSelectedConversationId(undefined);
    if (localEnabled)
      window.history.replaceState(null, "", window.location.pathname);
    setResetVersion((current) => current + 1);
    if (navigationOpen) {
      focusComposerOnClose.current = true;
      setNavigationOpen(false);
    } else {
      requestAnimationFrame(() =>
        document.getElementById("chat-draft")?.focus(),
      );
    }
  }
  function chooseTheme(value: Theme) {
    setTheme(value);
    try {
      if (value === "system") localStorage.removeItem("elfi-theme");
      else localStorage.setItem("elfi-theme", value);
    } catch {
      /* Current page still honors the choice. */
    }
    if (value === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = value;
  }

  return (
    <div
      className={`workspace ${collapsed ? "workspace-collapsed" : ""}`}
      data-interactive={interactive}
    >
      <a className="skip-link" href="#main-content">
        Skip to workspace
      </a>
      <aside
        ref={drawer}
        className={`sidebar ${navigationOpen ? "sidebar-open" : ""}`}
        aria-label="Conversation navigation"
        role={navigationOpen ? "dialog" : undefined}
        aria-modal={navigationOpen ? true : undefined}
      >
        <div className="sidebar-header">
          <Brand compact={collapsed && !navigationOpen} />
          <button
            ref={closeButton}
            className="icon-button mobile-close"
            type="button"
            onClick={closeNavigation}
            aria-label="Close navigation"
          >
            ×
          </button>
        </div>
        <div className="sidebar-body">
          <button
            className="new-chat-button"
            type="button"
            onClick={newChat}
            disabled={generationBusy}
            title={
              generationBusy
                ? "Wait for the current response or stop it"
                : "New chat"
            }
            aria-label="New chat"
          >
            <span aria-hidden="true">+</span>
            {(!collapsed || navigationOpen) && <span>New chat</span>}
          </button>
          <div className="sidebar-section-label">Conversations</div>
          {(!collapsed || navigationOpen) && (
            <>
              {historyState === "loading" ? (
                <p role="status">Loading conversations…</p>
              ) : historyState === "error" ? (
                <p role="alert">Conversation history is unavailable.</p>
              ) : conversations.length ? (
                <nav
                  aria-label="Saved conversations"
                  className="conversation-list"
                >
                  {conversations.map((conversation) => (
                    <button
                      key={conversation.id}
                      type="button"
                      className="conversation-link"
                      aria-current={
                        selectedConversationId === conversation.id
                          ? "page"
                          : undefined
                      }
                      disabled={generationBusy}
                      title={
                        generationBusy
                          ? "Wait for the current response or stop it"
                          : conversation.title
                      }
                      onClick={() => selectConversation(conversation.id)}
                    >
                      {conversation.title}
                    </button>
                  ))}
                </nav>
              ) : (
                <p>No conversations yet.</p>
              )}
              {historyCursor && (
                <button
                  type="button"
                  className="conversation-more"
                  disabled={historyState === "loading"}
                  onClick={() => {
                    void loadMoreHistory();
                  }}
                >
                  Load more conversations
                </button>
              )}
            </>
          )}
        </div>
        <div className="sidebar-footer">
          <span className="sidebar-footer-note">A quieter place to think.</span>
          <button
            className="icon-button collapse-button"
            type="button"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? "→" : "←"}
          </button>
        </div>
      </aside>
      {navigationOpen && (
        <button
          className="scrim"
          type="button"
          aria-label="Close navigation"
          onClick={closeNavigation}
        />
      )}
      <main className="main" id="main-content" inert={navigationOpen}>
        <header className="topbar">
          <div className="topbar-identity">
            <button
              ref={menuButton}
              className="icon-button mobile-menu"
              type="button"
              aria-label="Open navigation"
              aria-expanded={navigationOpen}
              onClick={() => setNavigationOpen(true)}
            >
              <svg
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>
            <span className="topbar-title">
              {conversations.find((item) => item.id === selectedConversationId)
                ?.title ?? "New conversation"}
            </span>
          </div>
          <div className="auth-topbar-actions">
            <AppearanceControl theme={theme} onChange={chooseTheme} />
            {authenticated && accountEmail && onLogout && (
              <AccountMenu email={accountEmail} onLogout={onLogout} />
            )}
          </div>
        </header>
        {localEnabled ? (
          <LocalInferenceWorkspace
            authenticated={authenticated}
            resetVersion={resetVersion}
            conversationId={selectedConversationId}
            busy={generationBusy}
            onReady={handleLocalReady}
            onAccepted={handleConversationAccepted}
            onBusyChange={setGenerationBusy}
            onGenerationSettled={() => {
              void refreshHistory();
            }}
          />
        ) : (
          <ChatWorkspace resetVersion={resetVersion} />
        )}
      </main>
    </div>
  );
}
