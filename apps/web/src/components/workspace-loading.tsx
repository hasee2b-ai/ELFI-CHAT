import type { ReactNode } from "react";

export function WorkspaceHistoryPlaceholder() {
  return (
    <div className="workspace-history-placeholder" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

export function WorkspaceChatPlaceholder({
  status,
  failure,
}: {
  status: string;
  failure?: ReactNode;
}) {
  return (
    <div className="chat-workspace chat-active workspace-chat-placeholder">
      {failure ? (
        <div className="workspace-load-error">{failure}</div>
      ) : (
        <>
          <p className="sr-only" role="status">
            {status}
          </p>
          <div className="workspace-transcript-placeholder" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </div>
        </>
      )}
      <div className="composer-wrap" aria-hidden="true">
        <div className="composer-placeholder">
          <div className="workspace-input-placeholder" />
          <div className="composer-actions workspace-controls-placeholder">
            <span />
            <span />
            <span />
          </div>
        </div>
      </div>
    </div>
  );
}

export function WorkspaceLoading({
  failure,
}: {
  failure?: ReactNode;
} = {}) {
  return (
    <div className="workspace workspace-loading">
      <aside className="sidebar" aria-hidden="true">
        <div className="sidebar-header">
          <span className="workspace-title-placeholder" />
        </div>
        <div className="sidebar-body">
          <WorkspaceHistoryPlaceholder />
        </div>
      </aside>
      <main className="main">
        <header className="topbar" aria-hidden="true">
          <span className="workspace-title-placeholder" />
        </header>
        <WorkspaceChatPlaceholder
          status="Checking your session…"
          failure={failure}
        />
      </main>
    </div>
  );
}
