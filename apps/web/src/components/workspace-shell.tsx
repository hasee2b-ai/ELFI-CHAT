"use client";

import { useEffect, useRef, useState } from "react";

type Theme = "system" | "light" | "dark";

export function WorkspaceShell() {
  const [theme, setTheme] = useState<Theme>("system");
  const [navigationOpen, setNavigationOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const stored = localStorage.getItem("elfi-theme");
        if (stored === "light" || stored === "dark") setTheme(stored);
      } catch {
        // Browsers may disable storage; system preference remains available.
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!navigationOpen) return;
    closeButton.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setNavigationOpen(false);
        menuButton.current?.focus();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [navigationOpen]);

  function closeNavigation() {
    setNavigationOpen(false);
    menuButton.current?.focus();
  }

  function chooseTheme(value: Theme) {
    setTheme(value);
    if (value === "system") {
      try {
        localStorage.removeItem("elfi-theme");
      } catch {
        /* Storage can be unavailable. */
      }
      delete document.documentElement.dataset.theme;
    } else {
      try {
        localStorage.setItem("elfi-theme", value);
      } catch {
        /* Keep the current page preference. */
      }
      document.documentElement.dataset.theme = value;
    }
  }

  function handleThemeChange(value: string) {
    if (value === "system" || value === "light" || value === "dark")
      chooseTheme(value);
  }

  return (
    <div className="workspace">
      <aside
        className={`sidebar ${navigationOpen ? "sidebar-open" : ""}`}
        aria-label="Conversation navigation"
      >
        <div className="sidebar-header">
          <span className="wordmark">
            ELFI <strong>CHAT</strong>
          </span>
          <button
            ref={closeButton}
            className="mobile-close"
            type="button"
            onClick={closeNavigation}
          >
            Close
          </button>
        </div>
        <div className="sidebar-body">
          <h2>Conversations</h2>
          <p>Your conversations will appear here when chat is available.</p>
        </div>
        <div className="sidebar-footer">A quieter place to think.</div>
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
          <button
            ref={menuButton}
            className="mobile-menu"
            type="button"
            aria-label="Open navigation"
            aria-expanded={navigationOpen}
            onClick={() => setNavigationOpen(true)}
          >
            Menu
          </button>
          <span className="topbar-title">ELFI CHAT</span>
          <label className="theme-control">
            Appearance{" "}
            <select
              aria-label="Appearance"
              value={theme}
              onChange={(event) => handleThemeChange(event.target.value)}
            >
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
        </header>
        <div className="empty-state">
          <div className="empty-rule" aria-hidden="true" />
          <h1>A clear space for conversation.</h1>
          <p>
            ELFI CHAT is being prepared. Your conversations will live here when
            the chat experience is ready.
          </p>
          <span className="phase-note">Workspace foundation · Phase 01</span>
        </div>
      </main>
    </div>
  );
}
