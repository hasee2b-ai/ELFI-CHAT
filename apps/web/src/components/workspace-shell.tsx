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
import { ConversationSearch } from "../features/chat/components/conversation-search";
import {
  ConversationActions,
  ConversationIcon,
} from "../features/chat/components/conversation-actions";
import { manageConversation } from "../features/chat/services/conversation-management";
import type { ConversationMutation } from "../features/chat/services/conversation-management";
import { WorkspaceHistoryPlaceholder } from "./workspace-loading";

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
  initialConversationId,
  accountEmail,
  onLogout,
}: {
  authenticated?: boolean;
  initialConversationId?: string;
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
  >(authenticated ? "loading" : "idle");
  const [conversations, setConversations] = useState<
    LocalConversationSummary[]
  >([]);
  const [historyCursor, setHistoryCursor] = useState<string>();
  const [selectedConversationId, setSelectedConversationId] = useState(
    initialConversationId,
  );
  const [restoredTitle, setRestoredTitle] = useState<{
    id: string;
    title: string;
  }>();
  const [generationBusy, setGenerationBusy] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);
  const focusComposerOnClose = useRef(false);
  const historyEpoch = useRef(0);
  const mutationPending = useRef(false);

  const refreshHistory = useCallback(async () => {
    const epoch = ++historyEpoch.current;
    setHistoryState("loading");
    try {
      const page = await loadLocalConversations(
        undefined,
        historyFetch,
        authenticated ? AbortSignal.timeout(8_000) : undefined,
      );
      if (epoch !== historyEpoch.current) return;
      setConversations(page.items);
      setHistoryCursor(page.nextCursor);
      setHistoryState("ready");
    } catch {
      if (epoch === historyEpoch.current) setHistoryState("error");
    }
  }, [authenticated, historyFetch]);
  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    queueMicrotask(() => {
      if (active) void refreshHistory();
    });
    return () => {
      active = false;
    };
  }, [authenticated, refreshHistory]);
  async function loadMoreHistory() {
    if (!historyCursor || historyState === "loading") return;
    const epoch = ++historyEpoch.current;
    setHistoryState("loading");
    try {
      const page = await loadLocalConversations(
        historyCursor,
        historyFetch,
        authenticated ? AbortSignal.timeout(8_000) : undefined,
      );
      if (epoch !== historyEpoch.current) return;
      setConversations((current) => {
        const known = new Set(current.map((item) => item.id));
        return [
          ...current,
          ...page.items.filter((item) => !known.has(item.id)),
        ];
      });
      setHistoryCursor(page.nextCursor);
      setHistoryState("ready");
    } catch {
      if (epoch === historyEpoch.current) setHistoryState("error");
    }
  }
  const handleLocalReady = useCallback(() => {
    if (!authenticated) void refreshHistory();
  }, [authenticated, refreshHistory]);
  const handleConversationAccepted = useCallback((id: string) => {
    setSelectedConversationId(id);
    window.history.replaceState(
      null,
      "",
      `?conversation=${encodeURIComponent(id)}`,
    );
  }, []);
  const clearSelection = useCallback(() => {
    setSelectedConversationId(undefined);
    setRestoredTitle(undefined);
    if (localEnabled)
      window.history.replaceState(null, "", window.location.pathname);
    setResetVersion((current) => current + 1);
  }, [localEnabled]);
  const handleMissingConversation = useCallback(() => {
    clearSelection();
    void refreshHistory();
  }, [clearSelection, refreshHistory]);

  async function mutateConversation(id: string, change: ConversationMutation) {
    if (mutationPending.current)
      throw new Error("Wait for the current change and try again.");
    if (change === "delete" && generationBusy && selectedConversationId === id)
      throw new Error(
        "Stop the current response or wait for it to finish before deleting.",
      );
    mutationPending.current = true;
    try {
      const updated = await manageConversation(id, change);
      historyEpoch.current++;
      setConversations((items) =>
        updated
          ? items.map((item) => (item.id === id ? updated : item))
          : items.filter((item) => item.id !== id),
      );
      if (updated) {
        setRestoredTitle((current) =>
          current?.id === id ? { id, title: updated.title } : current,
        );
      } else if (selectedConversationId === id) {
        clearSelection();
      }
      // Rebuild the pagination cursor only when section membership changes.
      const rebuildHistory =
        !updated || (typeof change === "object" && "pinned" in change);
      if (rebuildHistory) {
        setHistoryCursor(undefined);
        await refreshHistory();
      } else {
        setHistoryState("ready");
      }
      if (rebuildHistory) {
        requestAnimationFrame(() => {
          (updated
            ? (document.getElementById(`conversation-actions-${id}`) ??
              document.querySelector<HTMLElement>(".new-chat-button"))
            : document.querySelector<HTMLElement>(".new-chat-button")
          )?.focus();
        });
      }
    } finally {
      mutationPending.current = false;
    }
  }

  useEffect(() => {
    if (!localEnabled || authenticated) return;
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
  }, [authenticated, localEnabled]);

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
      if (
        event.defaultPrevented ||
        document.querySelector(".conversation-management-dialog[open]")
      )
        return;
      if (event.key === "Escape") {
        setNavigationOpen(false);
      }
      if (event.key !== "Tab") return;
      const controls = drawer.current?.querySelectorAll<HTMLElement>(
        "button:not([disabled]):not([tabindex='-1']), select:not([disabled])",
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
    clearSelection();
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
          {authenticated && (
            <ConversationSearch
              disabled={generationBusy}
              onSelect={selectConversation}
            />
          )}
          <div className="sidebar-section-label">Conversations</div>
          {(!collapsed || navigationOpen) && (
            <>
              {historyState === "loading" && !conversations.length ? (
                <>
                  <p
                    className={authenticated ? "sr-only" : undefined}
                    role="status"
                  >
                    Loading conversations…
                  </p>
                  {authenticated && <WorkspaceHistoryPlaceholder />}
                </>
              ) : conversations.length ? (
                <nav
                  aria-label="Saved conversations"
                  className="conversation-list"
                >
                  {[true, false].map((pinned) => {
                    const group = conversations.filter(
                      (item) => Boolean(item.pinnedAt) === pinned,
                    );
                    if (!group.length) return null;
                    return (
                      <div key={String(pinned)} className="conversation-group">
                        {pinned && (
                          <h2 className="conversation-pinned-heading">
                            Pinned
                          </h2>
                        )}
                        {group
                          .sort(
                            (a, b) =>
                              (b.pinnedAt ?? "").localeCompare(
                                a.pinnedAt ?? "",
                              ) ||
                              b.lastActivityAt.localeCompare(
                                a.lastActivityAt,
                              ) ||
                              b.id.localeCompare(a.id),
                          )
                          .map((conversation) => (
                            <div
                              className="conversation-row"
                              key={conversation.id}
                            >
                              <button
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
                                onClick={() =>
                                  selectConversation(conversation.id)
                                }
                              >
                                {pinned && <ConversationIcon name="pin" />}
                                <span>{conversation.title}</span>
                              </button>
                              {authenticated && (
                                <ConversationActions
                                  item={conversation}
                                  onMutation={mutateConversation}
                                />
                              )}
                            </div>
                          ))}
                      </div>
                    );
                  })}
                </nav>
              ) : (
                (historyState === "ready" ||
                  (!authenticated && historyState === "idle")) && (
                  <p>No conversations yet.</p>
                )
              )}
              {historyState === "error" && (
                <p role="alert">
                  Conversation history is unavailable.{" "}
                  <button type="button" onClick={() => void refreshHistory()}>
                    Try again
                  </button>
                </p>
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
          {!authenticated && (
            <button
              className="system-appearance"
              type="button"
              aria-pressed={theme === "system"}
              onClick={() => chooseTheme("system")}
            >
              System appearance
            </button>
          )}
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
                ?.title ??
                (restoredTitle?.id === selectedConversationId
                  ? restoredTitle?.title
                  : undefined) ??
                (authenticated &&
                (selectedConversationId || historyState === "loading") ? (
                  <span
                    className="workspace-title-placeholder"
                    aria-hidden="true"
                  />
                ) : (
                  "New conversation"
                ))}
            </span>
          </div>
          <div className="auth-topbar-actions">
            <AppearanceControl theme={theme} onChange={chooseTheme} />
            {authenticated && accountEmail && onLogout && (
              <AccountMenu
                email={accountEmail}
                onLogout={onLogout}
                systemAppearance={theme === "system"}
                onSystemAppearance={() => chooseTheme("system")}
              />
            )}
          </div>
        </header>
        {localEnabled ? (
          <LocalInferenceWorkspace
            authenticated={authenticated}
            resetVersion={resetVersion}
            conversationId={selectedConversationId}
            busy={generationBusy}
            historyPending={
              authenticated &&
              historyState === "loading" &&
              !conversations.length
            }
            retryHistory={
              authenticated && historyState === "error" && !conversations.length
                ? refreshHistory
                : undefined
            }
            onReady={handleLocalReady}
            onAccepted={handleConversationAccepted}
            onRestoredTitle={setRestoredTitle}
            onMissing={handleMissingConversation}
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
