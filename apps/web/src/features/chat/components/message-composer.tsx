"use client";

import { useEffect, useRef } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";
import type { ChatModel } from "../types";
import type { ReasoningEffort } from "../reasoning";
import { ReasoningSelector } from "./reasoning-selector";

interface MessageComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  available: boolean;
  busy: boolean;
  onStop?: () => void;
  models?: readonly ChatModel[];
  selectedModelId?: string;
  onModelChange?: (id: string) => void;
  reasoning?: {
    values: readonly ReasoningEffort[];
    value: ReasoningEffort;
    onChange: (value: ReasoningEffort) => void;
  };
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
  onStop,
  models,
  selectedModelId,
  onModelChange,
  reasoning,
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
          {models && models.length === 1 && (
            <span
              className="composer-model"
              aria-label={`Model: ${models[0].name}`}
            >
              {models[0].name}
              {models[0].preview ? " · Preview" : ""}
            </span>
          )}
          {models && models.length > 1 && (
            <label className="composer-model-select">
              Model
              <select
                value={selectedModelId}
                onChange={(event) => onModelChange?.(event.target.value)}
              >
                {models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name}
                    {model.preview ? " · Preview" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          {reasoning && <ReasoningSelector {...reasoning} />}
          <span className="composer-hint">
            Enter to send · Shift + Enter for a new line
          </span>
          {busy && onStop ? (
            <button
              className="send-button stop-button"
              type="button"
              aria-label="Stop response"
              onClick={onStop}
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="currentColor"
                aria-hidden="true"
              >
                <rect x="5" y="5" width="14" height="14" rx="1" />
              </svg>
            </button>
          ) : (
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
          )}
        </div>
      </div>
      <p
        className="composer-notice"
        id="composer-notice"
        role={available ? undefined : "status"}
      >
        {available
          ? busy
            ? "Preparing response…"
            : "Ready to send"
          : "AI responses aren't available yet. Your draft stays here."}
      </p>
    </div>
  );
}
