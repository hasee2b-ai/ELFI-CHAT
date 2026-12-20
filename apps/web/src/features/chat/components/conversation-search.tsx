"use client";

import { useEffect, useId, useRef, useState } from "react";
import { searchConversations } from "../services/conversation-interactions";
import type { ConversationResult } from "../services/conversation-interactions";

function Highlight({ text, query }: { text: string; query: string }) {
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text
    .split(new RegExp(`(${literal})`, "giu"))
    .map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : part));
}

export function ConversationSearch({
  onSelect,
  disabled,
}: {
  onSelect: (id: string) => void;
  disabled: boolean;
}) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const version = useRef(0);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [results, setResults] = useState<ConversationResult[]>([]);
  const [next, setNext] = useState<string>();
  const [cursor, setCursor] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">(
    "idle",
  );
  const query = value.trim();

  function change(value: string) {
    version.current++;
    setValue(value);
    setStatus(value.trim() ? "loading" : "idle");
    setResults([]);
    setNext(undefined);
    setCursor(undefined);
  }

  function close() {
    dialog.current?.close();
    setOpen(false);
    change("");
    trigger.current?.focus();
  }

  useEffect(() => {
    if (!open || !query) return;
    const controller = new AbortController();
    const current = version.current;
    const timer = window.setTimeout(
      () => {
        void searchConversations(query, controller.signal, cursor).then(
          (page) => {
            if (controller.signal.aborted || current !== version.current)
              return;
            setResults((items) =>
              cursor
                ? [
                    ...items,
                    ...page.items.filter(
                      (candidate) =>
                        !items.some((item) => item.id === candidate.id),
                    ),
                  ]
                : page.items,
            );
            setNext(page.nextCursor);
            setStatus("ready");
          },
          () => {
            if (!controller.signal.aborted && current === version.current)
              setStatus("error");
          },
        );
      },
      cursor ? 0 : 300,
    );
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, query, cursor, attempt, value]);

  return (
    <>
      <button
        type="button"
        ref={trigger}
        accessKey="j"
        disabled={disabled}
        className="conversation-search-trigger"
        aria-label="Search conversations"
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
          input.current?.focus();
        }}
      >
        <svg
          aria-hidden="true"
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        >
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m16 16 4 4" />
        </svg>
        <span>Search conversations</span>
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={heading}
        className="conversation-management-dialog conversation-search-dialog"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            close();
          }
        }}
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
      >
        <div className="conversation-search-panel">
          <div className="conversation-search-heading">
            <h2 id={heading}>Search conversations</h2>
            <button type="button" aria-label="Close search" onClick={close}>
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              >
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
          <div className="conversation-search-field">
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            >
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="m16 16 4 4" />
            </svg>
            <input
              type="search"
              aria-label="Search query"
              ref={input}
              value={value}
              maxLength={240}
              placeholder="Search conversations..."
              onChange={(event) => change(event.target.value)}
            />
            {value && (
              <button
                type="button"
                onClick={() => {
                  change("");
                  input.current?.focus();
                }}
              >
                Clear
              </button>
            )}
          </div>
          {status === "loading" && <p role="status">Searching…</p>}
          {status === "error" && (
            <p role="alert">
              Search is unavailable.{" "}
              <button
                type="button"
                onClick={() => {
                  setStatus("loading");
                  setAttempt((current) => current + 1);
                }}
              >
                Try again
              </button>
            </p>
          )}
          {status === "ready" && !results.length && (
            <p role="status">No conversations found.</p>
          )}
          {results.length > 0 && (
            <ul className="conversation-search-results">
              {results.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      onSelect(item.id);
                    }}
                  >
                    <strong>
                      <Highlight text={item.title} query={query} />
                    </strong>
                    {item.snippet && (
                      <span>
                        <Highlight text={item.snippet} query={query} />
                      </span>
                    )}
                    <time dateTime={item.lastActivityAt}>
                      {new Date(item.lastActivityAt).toLocaleDateString()}
                    </time>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {next && status === "ready" && (
            <button
              type="button"
              onClick={() => {
                setStatus("loading");
                setCursor(next);
              }}
            >
              Load more results
            </button>
          )}
        </div>
      </dialog>
    </>
  );
}
