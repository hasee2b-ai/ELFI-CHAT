"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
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
import { Brand } from "./brand";

function SidebarIcon({ closing = false }: { closing?: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
      <path d="M8 4v12" />
      <path d={closing ? "m14 8-2 2 2 2" : "m12 8 2 2-2 2"} />
    </svg>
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
  const [mobileLayout, setMobileLayout] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const sidebarId = useId();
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
  const expandButton = useRef<HTMLButtonElement>(null);
  const collapseButton = useRef<HTMLButtonElement>(null);
  const restoreDesktopFocus = useRef(false);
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
    const narrow = window.matchMedia("(max-width: 760px)");
    let active = true;
    function syncLayout() {
      if (!active) return;
      setMobileLayout(narrow.matches);
      if (!narrow.matches) setNavigationOpen(false);
    }
    queueMicrotask(syncLayout);
    narrow.addEventListener("change", syncLayout);
    return () => {
      active = false;
      narrow.removeEventListener("change", syncLayout);
    };
  }, []);

  useLayoutEffect(() => {
    if (!restoreDesktopFocus.current) return;
    restoreDesktopFocus.current = false;
    (collapsed ? expandButton : collapseButton).current?.focus({
      preventScroll: true,
    });
  }, [collapsed]);

  function toggleDesktopSidebar() {
    restoreDesktopFocus.current = true;
    setCollapsed((current) => !current);
  }

  useEffect(() => {
    if (!navigationOpen) {
      if (wasOpen.current) {
        wasOpen.current = false;
        const focusComposer = focusComposerOnClose.current;
        focusComposerOnClose.current = false;
        const frame = requestAnimationFrame(() => {
          const target = focusComposer
            ? document.getElementById("chat-draft")
            : mobileLayout
              ? menuButton.current
              : (collapsed ? expandButton : collapseButton).current;
          target?.focus({ preventScroll: true });
        });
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
      const visible = Array.from(controls ?? []).filter(
        (control) => control.getClientRects().length > 0,
      );
      const first = visible[0];
      const last = visible.at(-1);
      if (!first || !last) return;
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
  }, [collapsed, mobileLayout, navigationOpen]);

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
      <a className="skip-link" href="#main-content" inert={navigationOpen}>
        Skip to workspace
      </a>
      <aside
        ref={drawer}
        id={sidebarId}
        className={`sidebar ${navigationOpen ? "sidebar-open" : ""}`}
        aria-label="Conversation navigation"
        role={navigationOpen ? "dialog" : undefined}
        aria-modal={navigationOpen ? true : undefined}
        inert={!navigationOpen && (mobileLayout || collapsed)}
      >
        <div className="sidebar-panel">
          <div className="sidebar-header">
            <Brand />
            <button
              ref={collapseButton}
              className="icon-button collapse-button"
              type="button"
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              aria-controls={sidebarId}
              onClick={toggleDesktopSidebar}
            >
              <SidebarIcon closing />
            </button>
            <button
              ref={closeButton}
              className="icon-button mobile-close"
              type="button"
              onClick={closeNavigation}
              aria-label="Close navigation"
            >
              <SidebarIcon closing />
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
              <span>New chat</span>
            </button>
            {authenticated && (
              <ConversationSearch
                disabled={generationBusy}
                onSelect={selectConversation}
              />
            )}
            <div className="sidebar-section-label">Conversations</div>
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
                        <h2 className="conversation-pinned-heading">Pinned</h2>
                      )}
                      {group
                        .sort(
                          (a, b) =>
                            (b.pinnedAt ?? "").localeCompare(
                              a.pinnedAt ?? "",
                            ) ||
                            b.lastActivityAt.localeCompare(a.lastActivityAt) ||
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
          </div>
          <div className="sidebar-footer">
            {authenticated && accountEmail && onLogout && (
              <AccountMenu
                email={accountEmail}
                onLogout={onLogout}
                systemAppearance={theme === "system"}
                onSystemAppearance={() => chooseTheme("system")}
              />
            )}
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
          </div>
        </div>
      </aside>
      {navigationOpen && (
        <button
          className="scrim"
          type="button"
          aria-label="Close navigation"
          tabIndex={-1}
          onClick={closeNavigation}
        />
      )}
      <main className="main" id="main-content" inert={navigationOpen}>
        <header className="topbar">
          <div className="topbar-identity">
            <div className="sidebar-reopen">
              {collapsed && (
                <button
                  ref={expandButton}
                  className="icon-button expand-button"
                  type="button"
                  aria-label="Expand sidebar"
                  title="Expand sidebar"
                  aria-controls={sidebarId}
                  aria-expanded={false}
                  onClick={toggleDesktopSidebar}
                >
                  <SidebarIcon />
                </button>
              )}
            </div>
            <button
              ref={menuButton}
              className="icon-button mobile-menu"
              type="button"
              aria-label="Open navigation"
              aria-expanded={navigationOpen}
              aria-controls={sidebarId}
              onClick={() => setNavigationOpen(true)}
            >
              <SidebarIcon />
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
