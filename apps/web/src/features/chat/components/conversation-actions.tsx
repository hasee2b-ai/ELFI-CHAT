"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { ConversationMutation } from "../services/conversation-management";
import type { LocalConversationSummary } from "../services/local-chat-service";
import { downloadConversation } from "../services/conversation-interactions";

export function ConversationIcon({
  name,
}: {
  name: "menu" | "pin" | "rename" | "delete" | "export";
}) {
  const paths = {
    menu: "M5 12h.01M12 12h.01M19 12h.01",
    pin: "m15 3 6 6-3 1-3 3v3l-2 2-7-7 2-2h3l3-3 1-3ZM9.5 14.5 3 21",
    rename: "m13.5 6.5 4 4M5 19l1-4 10-10a2.8 2.8 0 0 1 4 4L10 19H5Z",
    delete: "M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 10v7m4-7v7",
    export: "M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4",
  };
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "menu" ? 2.7 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function ConversationActions({
  item,
  onMutation,
}: {
  item: LocalConversationSummary;
  onMutation: (id: string, change: ConversationMutation) => Promise<void>;
}) {
  const menuId = useId();
  const dialogTitle = useId();
  const dialogDescription = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const working = useRef(false);
  const restoreDialogFocus = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const [mode, setMode] = useState<"rename" | "delete" | "export">();
  const [title, setTitle] = useState(item.title);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  function dismissMenu(restoreFocus = false) {
    if (menu.current?.matches(":popover-open")) menu.current.hidePopover();
    if (restoreFocus) trigger.current?.focus();
  }

  useEffect(() => {
    if (!expanded) return;
    function dismiss() {
      if (menu.current?.matches(":popover-open")) menu.current.hidePopover();
    }
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [expanded]);

  useEffect(() => {
    const element = dialog.current;
    if (!mode || !element) return;
    element.showModal();
    if (mode === "rename") titleInput.current?.focus();
    else cancelButton.current?.focus();
    return () => {
      if (element.open) element.close();
    };
  }, [mode]);

  useEffect(() => {
    if (mode || pending || !restoreDialogFocus.current) return;
    restoreDialogFocus.current = false;
    trigger.current?.focus();
  }, [mode, pending]);

  function toggle(first = true) {
    const button = trigger.current;
    const popup = menu.current;
    if (!button || !popup) return;
    if (popup.matches(":popover-open")) {
      dismissMenu(true);
      return;
    }
    const bounds = button.getBoundingClientRect();
    popup.showPopover();
    const { width, height } = popup.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(bounds.right - width, window.innerWidth - width - 8),
    );
    const top =
      bounds.bottom + height + 8 < window.innerHeight
        ? bounds.bottom + 3
        : Math.max(8, bounds.top - height - 3);
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
    const items = popup.querySelectorAll<HTMLButtonElement>("button");
    (first ? items[0] : items[items.length - 1])?.focus();
  }

  function menuKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismissMenu(true);
      return;
    }
    if (event.key === "Tab") {
      dismissMenu(true);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll("button")];
    const index = items.findIndex((item) => item === document.activeElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
            items.length;
    items[next]?.focus();
  }

  function openDialog(next: "rename" | "delete" | "export") {
    dismissMenu(true);
    setError("");
    setTitle(item.title);
    setMode(next);
  }

  function closeDialog() {
    restoreDialogFocus.current = true;
    setMode(undefined);
  }

  async function save(change: ConversationMutation | "md" | "txt") {
    if (working.current) return;
    if (
      typeof change === "object" &&
      "title" in change &&
      (!change.title ||
        Array.from(change.title).length > 120 ||
        /[\p{Cc}\uD800-\uDFFF]/u.test(change.title))
    ) {
      setError("Enter a title of 1 to 120 characters.");
      titleInput.current?.focus();
      return;
    }
    working.current = true;
    setPending(true);
    setError("");
    try {
      if (change === "md" || change === "txt")
        await downloadConversation(item.id, change);
      else await onMutation(item.id, change);
      closeDialog();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The change could not be saved. Try again.",
      );
    } finally {
      working.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        id={`conversation-actions-${item.id}`}
        className="conversation-actions-trigger"
        aria-label={`Actions for ${item.title}`}
        aria-haspopup="menu"
        aria-expanded={expanded}
        aria-controls={menuId}
        disabled={pending && !mode}
        onClick={() => toggle()}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            toggle(event.key === "ArrowDown");
          }
        }}
      >
        <ConversationIcon name="menu" />
      </button>
      <div
        id={menuId}
        ref={menu}
        popover="auto"
        role="menu"
        aria-label="Conversation actions"
        className="conversation-actions-menu"
        onKeyDown={menuKey}
        onToggle={(event) =>
          setExpanded(event.currentTarget.matches(":popover-open"))
        }
      >
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => {
            dismissMenu(true);
            void save({ pinned: !item.pinnedAt });
          }}
        >
          <ConversationIcon name="pin" />
          {item.pinnedAt ? "Unpin" : "Pin"}
        </button>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => openDialog("rename")}
        >
          <ConversationIcon name="rename" />
          Rename
        </button>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => openDialog("export")}
        >
          <ConversationIcon name="export" />
          Export conversation
        </button>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="conversation-destructive"
          onClick={() => openDialog("delete")}
        >
          <ConversationIcon name="delete" />
          Delete
        </button>
      </div>
      {!mode && error && (
        <p className="conversation-action-error" role="alert">
          {error}
        </p>
      )}
      {mode && (
        <dialog
          ref={dialog}
          className="conversation-management-dialog"
          aria-labelledby={dialogTitle}
          aria-describedby={mode === "delete" ? dialogDescription : undefined}
          onCancel={(event) => {
            event.preventDefault();
            if (!working.current) closeDialog();
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (mode !== "export")
                void save(
                  mode === "delete" ? "delete" : { title: title.trim() },
                );
            }}
          >
            <h2 id={dialogTitle}>
              {mode === "rename"
                ? "Rename conversation"
                : mode === "export"
                  ? "Export conversation"
                  : "Delete conversation?"}
            </h2>
            {mode === "rename" ? (
              <label>
                Conversation title
                <input
                  ref={titleInput}
                  value={title}
                  disabled={pending}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
            ) : mode === "delete" ? (
              <p id={dialogDescription}>
                <strong>{item.title}</strong> and its messages will be
                permanently deleted. This cannot be undone.
              </p>
            ) : null}
            {error && (
              <p className="conversation-action-error" role="alert">
                {error}
              </p>
            )}
            <div className="conversation-dialog-actions">
              <button
                ref={cancelButton}
                type="button"
                disabled={pending}
                onClick={closeDialog}
              >
                Cancel
              </button>
              {mode === "export" ? (
                <>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void save("md")}
                  >
                    Markdown (.md)
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void save("txt")}
                  >
                    Plain text (.txt)
                  </button>
                </>
              ) : (
                <button
                  type="submit"
                  disabled={pending}
                  className={
                    mode === "delete" ? "conversation-destructive" : undefined
                  }
                >
                  {mode === "delete"
                    ? pending
                      ? "Deleting…"
                      : "Delete conversation"
                    : pending
                      ? "Saving…"
                      : "Save"}
                </button>
              )}
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}
