"use client";

import { useEffect, useRef } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";

interface MessageComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  available: boolean;
  busy: boolean;
}

export function canSubmit(
  value: string,
  available: boolean,
  busy: boolean,
): boolean {
  return available && !busy && value.trim().length > 0;
}

export function MessageComposer({
  value,
  onChange,
  onSubmit,
  available,
  busy,
}: MessageComposerProps) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const ready = canSubmit(value, available, busy);

  useEffect(() => {
    if (textarea.current) resize(textarea.current);
  }, [value]);

  function resize(element: HTMLTextAreaElement) {
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 208)}px`;
  }

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    onChange(event.target.value);
    resize(event.target);
  }

  function handleKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      if (ready) onSubmit();
    }
  }

  return (
    <div className="composer-wrap">
      <div className="composer">
        <label className="sr-only" htmlFor="chat-draft">
          Message ELFI CHAT
        </label>
        <textarea
          ref={textarea}
          id="chat-draft"
          rows={1}
          value={value}
          onChange={handleChange}
          onKeyDown={handleKey}
          placeholder="Ask ELFI anything…"
          aria-describedby="composer-notice"
        />
        <div className="composer-actions">
          <span className="composer-hint">
            Enter to send · Shift + Enter for a new line
          </span>
          <button
            className="send-button"
            type="button"
            aria-label="Send message"
            disabled={!ready}
            onClick={onSubmit}
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M12 19V5m0 0-6 6m6-6 6 6" />
            </svg>
          </button>
        </div>
      </div>
      <p className="composer-notice" id="composer-notice" role="status">
        {available
          ? busy
            ? "Preparing response…"
            : "Ready to send"
          : "AI responses aren't available yet. Your draft stays here."}
      </p>
    </div>
  );
}
