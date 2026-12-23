"use client";

import {
  ImageDraftList,
  ImagePicker,
  ImageThumbnail,
  retainedImagesNotice,
  useImageDraft,
} from "./chat-images";
import type { ChatImage } from "../types";
import { useEffect, useRef, useState } from "react";

export function EditableUserMessage({
  text,
  images,
  imageInput,
  onEdit,
  busy,
}: {
  text: string;
  images?: ChatImage[];
  imageInput?: boolean;
  onEdit?: (
    replacement: string,
    images: ChatImage[],
    accepted: () => void,
  ) => Promise<void>;
  busy: boolean;
}) {
  const attachments = useImageDraft();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const submitted = useRef(false);
  const blockedImages = !imageInput && attachments.items.length > 0;
  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  function cancel() {
    attachments.reset();
    setEditing(false);
    setError("");
    requestAnimationFrame(() => button.current?.focus());
  }

  async function send() {
    if (
      !onEdit ||
      busy ||
      submitted.current ||
      blockedImages ||
      attachments.uploading
    )
      return;
    if (
      !draft.trim() ||
      draft.length > 8000 ||
      /[\uD800-\uDFFF]/u.test(draft)
    ) {
      setError("Enter a message of 1 to 8,000 characters.");
      return;
    }
    submitted.current = true;
    setPending(true);
    setError("");
    try {
      await onEdit(draft, attachments.images, () => attachments.reset(true));
    } finally {
      submitted.current = false;
      setPending(false);
    }
  }

  if (editing)
    return (
      <form
        className="message-edit-form"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !pending) {
            event.preventDefault();
            cancel();
          }
        }}
      >
        <label>
          Edited message{" "}
          <textarea
            ref={field}
            rows={4}
            value={draft}
            readOnly={pending}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <ImageDraftList draft={attachments} disabled={pending} />
        {imageInput && (
          <ImagePicker add={attachments.add} disabled={pending || busy} />
        )}
        {blockedImages && <p role="status">{retainedImagesNotice}</p>}
        <p>Sending starts a separate conversation from this message.</p>
        {error && (
          <p role="alert" className="message-error">
            {error}
          </p>
        )}
        <div className="conversation-dialog-actions">
          <button type="button" onClick={cancel} disabled={pending}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={pending || busy || attachments.uploading || blockedImages}
          >
            {pending ? "Sending…" : "Send edited message"}
          </button>
        </div>
      </form>
    );
  return (
    <div className="editable-message">
      <div>
        <p className="user-content">{text}</p>
        {!!images?.length && (
          <div className="chat-images">
            {images.map((image) => (
              <ImageThumbnail key={image.id} image={image} />
            ))}
          </div>
        )}
      </div>
      {onEdit && (
        <button
          type="button"
          disabled={busy}
          ref={button}
          className="assistant-action-button message-edit-trigger"
          aria-label="Edit message"
          title="Edit message"
          onClick={() => {
            attachments.reset(false, images);
            setDraft(text);
            setEditing(true);
          }}
        >
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m13.5 6.5 4 4M5 19l1-4 10-10a2.8 2.8 0 0 1 4 4L10 19H5Z" />
          </svg>
        </button>
      )}
    </div>
  );
}
