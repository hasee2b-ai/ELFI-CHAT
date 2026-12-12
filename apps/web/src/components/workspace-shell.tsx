"use client";

import { useEffect, useRef, useState } from "react";
import { ChatWorkspace } from "../features/chat/components/chat-workspace";

type Theme = "system" | "light" | "dark";

function Brand({ compact = false }: { compact?: boolean }) {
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

function AppearanceControl({
  theme,
  onChange,
}: {
  theme: Theme;
  onChange: (theme: Theme) => void;
}) {
  return (
    <label className="appearance-control">
      <span className="appearance-label">
        <svg
          viewBox="0 0 24 24"
          width="17"
          height="17"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
        </svg>
        Appearance
      </span>
      <select
        value={theme}
        onChange={(event) => {
          const value = event.target.value;
          if (value === "system" || value === "light" || value === "dark")
            onChange(value);
        }}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}

export function WorkspaceShell() {
  const [theme, setTheme] = useState<Theme>("system");
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [interactive, setInteractive] = useState(false);
  const [resetVersion, setResetVersion] = useState(0);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);
  const focusComposerOnClose = useRef(false);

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
            aria-label="New chat"
            title="New chat"
          >
            <span aria-hidden="true">+</span>
            {(!collapsed || navigationOpen) && <span>New chat</span>}
          </button>
          <div className="sidebar-section-label">Conversations</div>
          {!collapsed && (
            <>
              <p>No conversations yet.</p>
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
            <span className="topbar-title">New conversation</span>
          </div>
          <AppearanceControl theme={theme} onChange={chooseTheme} />
        </header>
        <ChatWorkspace resetVersion={resetVersion} />
      </main>
    </div>
  );
}
