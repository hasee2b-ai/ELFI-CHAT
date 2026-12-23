"use client";

import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";
import type { ChatModel } from "../types";
import type { ReasoningEffort } from "../reasoning";
import {
  ImageDraftList,
  ImagePicker,
  retainedImagesNotice,
} from "./chat-images";
import type { useImageDraft } from "./chat-images";
import { ReasoningSelector } from "./reasoning-selector";
import { ComposerMenu } from "./composer-menu";

interface MessageComposerProps {
  value: string;
  imageDraft?: ReturnType<typeof useImageDraft>;
  imageInput?: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
  available: boolean;
  busy: boolean;
  onStop?: () => void;
  models?: readonly ChatModel[];
  selectedModelId?: string;
  onModelChange?: (id: string) => void;
  reasoningAnnouncement?: string;
  modelPreferenceError?: string;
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
  imageDraft,
  imageInput = true,
  onChange,
  onSubmit,
  available,
  busy,
  onStop,
  models,
  selectedModelId,
  onModelChange,
  reasoningAnnouncement,
  modelPreferenceError,
  reasoning,
}: MessageComposerProps) {
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const canAttach = Boolean(imageDraft && imageInput && available && !busy);
  const blockedImages = !imageInput && Boolean(imageDraft?.items.length);
  const ready =
    canSubmit(value, available, busy) &&
    !imageDraft?.uploading &&
    !blockedImages;

  const notice = !available
    ? "AI responses aren't available yet. Your draft stays here."
    : blockedImages
      ? retainedImagesNotice
      : imageDraft?.items.length && !value.trim()
        ? "Add a text prompt to send your images."
        : "";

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
      <div
        className="composer"
        data-image-drag={dragging && canAttach ? "" : undefined}
        onDragEnter={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          if (!canAttach) return;
          dragDepth.current++;
          setDragging(true);
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (!dragDepth.current) setDragging(false);
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = canAttach ? "copy" : "none";
        }}
        onDrop={(event) => {
          dragDepth.current = 0;
          setDragging(false);
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          if (canAttach) imageDraft?.add(Array.from(event.dataTransfer.files));
        }}
      >
        {imageDraft && <ImageDraftList draft={imageDraft} disabled={busy} />}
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
          onPaste={(event) => {
            if (!canAttach || !imageDraft) return;
            const files = Array.from(event.clipboardData.items)
              .filter((item) => item.kind === "file")
              .flatMap((item) => {
                const file = item.getAsFile();
                return file ? [file] : [];
              });
            if (!files.length) return;
            if (!event.clipboardData.getData("text/plain"))
              event.preventDefault();
            imageDraft.add(files);
          }}
          placeholder="Ask ELFI anything…"
          aria-describedby={
            notice ? "composer-keys composer-notice" : "composer-keys"
          }
        />
        <div className="composer-actions">
          {imageDraft && imageInput && (
            <ImagePicker add={imageDraft.add} disabled={!canAttach} />
          )}
          {models && models.length === 1 && (
            <span
              className="composer-model"
              aria-label={`Model: ${models[0].name}`}
            >
              {models[0].name}
              {models[0].preview ? " · Preview" : ""}
            </span>
          )}
          {models && models.length > 1 && selectedModelId && (
            <div className="composer-model-select">
              <ComposerMenu
                label="Model"
                values={models.map((model) => model.id)}
                value={selectedModelId}
                onChange={(id) => onModelChange?.(id)}
                options={Object.fromEntries(
                  models.map((model) => [
                    model.id,
                    {
                      label: model.name,
                      compactLabel: model.name.replace(/^SenseNova /, ""),
                      description: model.description,
                    },
                  ]),
                )}
              />
            </div>
          )}
          {reasoning && <ReasoningSelector {...reasoning} />}
          <span className="sr-only" id="composer-keys">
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
      <span className="sr-only" role="status">
        {reasoningAnnouncement}
      </span>
      {modelPreferenceError && (
        <p className="composer-notice" role="alert">
          {modelPreferenceError}
        </p>
      )}
      {notice && (
        <p className="composer-notice" id="composer-notice" role="status">
          {notice}
        </p>
      )}
    </div>
  );
}
