"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import type { ChatImage } from "../types";

const maxBytes = 5 * 1024 * 1024;
const chunkBytes = 2 * 1024 * 1024;
export const ChunkedImageUploads = createContext(false);
export const retainedImagesNotice =
  "Remove the draft images or switch to Flash Lite to send this message.";
const path = (id: string) => `/v1/attachments/${id}`;
async function imageRequest(url: string, init: RequestInit) {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    redirect: "error",
    credentials: "same-origin",
  });
  if (response.status === 401)
    window.dispatchEvent(new Event("elfi-session-ended"));
  return response;
}
type Draft = {
  key: string;
  filename: string;
  saved?: ChatImage;
  staged?: boolean;
  controller?: AbortController;
};

function discard(id: string) {
  void imageRequest(path(id) + "/remove", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Elfi-Request": "1" },
    body: "{}",
  }).catch(() => undefined);
}

async function uploadChunks(file: File, signal: AbortSignal) {
  const post = (
    path: string,
    body: string | Blob,
    contentType: string,
    requestSignal: AbortSignal,
  ) =>
    imageRequest(path, {
      method: "POST",
      body,
      signal: requestSignal,
      headers: { "Content-Type": contentType, "X-Elfi-Request": "1" },
    });
  const json = (path: string, body: object, requestSignal = signal) =>
    post(path, JSON.stringify(body), "application/json", requestSignal);
  const initialized = await json("/v1/uploads", {
    filename: file.name.slice(0, 120).toWellFormed(),
    size: file.size,
  });
  if (!initialized.ok) throw new Error("Upload initialization failed");
  const value: unknown = await initialized.json();
  if (
    !value ||
    typeof value !== "object" ||
    !("data" in value) ||
    !value.data ||
    typeof value.data !== "object" ||
    !("id" in value.data) ||
    typeof value.data.id !== "string" ||
    !/^[a-f0-9-]{36}$/.test(value.data.id)
  )
    throw new Error("Invalid upload session");
  const base = "/v1/uploads/" + value.data.id;
  let finalized = false;
  try {
    for (let offset = 0; offset < file.size; offset += chunkBytes) {
      const send = () =>
        post(
          `${base}/chunks/${offset / chunkBytes}`,
          file.slice(offset, offset + chunkBytes),
          "application/octet-stream",
          signal,
        );
      const result = await send().catch(() => {
        signal.throwIfAborted();
        return send();
      });
      if (!result.ok) throw new Error("Image chunk failed");
    }
    const finish = async () => {
      const response = await json(base + "/finalize", {});
      if (!response.ok) return null;
      return { data: (await response.json()) as unknown };
    };
    const result = await finish().catch(() => {
      signal.throwIfAborted();
      return finish();
    });
    if (result === null) throw new Error("Image finalization failed");
    finalized = true;
    return result.data;
  } finally {
    if (!finalized)
      void json(base + "/cancel", {}, AbortSignal.timeout(5000)).catch(
        () => undefined,
      );
  }
}

export function useImageDraft() {
  const chunked = useContext(ChunkedImageUploads);
  const [items, setItems] = useState<Draft[]>([]);
  const [error, setError] = useState("");
  const current = useRef<Draft[]>([]);
  function update(next: Draft[]) {
    current.current = next;
    setItems(next);
  }
  function reset(accepted = false, retained: readonly ChatImage[] = []) {
    for (const item of current.current) {
      item.controller?.abort();
      if (!accepted && item.staged && item.saved) discard(item.saved.id);
    }
    update(
      retained.map((saved) => ({
        key: saved.id,
        filename: saved.filename,
        saved,
      })),
    );
    setError("");
  }
  useEffect(
    () => () => {
      const previous = current.current;
      current.current = [];
      for (const item of previous) {
        item.controller?.abort();
        if (item.staged && item.saved) discard(item.saved.id);
      }
    },
    [],
  );

  function add(files: File[]) {
    setError("");
    for (const file of files) {
      if (current.current.length >= 4) {
        setError("You can attach up to four images.");
        break;
      }
      if (
        !file.size ||
        file.size > maxBytes ||
        !["", "image/png", "image/jpeg"].includes(file.type)
      ) {
        setError("Choose a JPEG or PNG image up to 5 MiB.");
        continue;
      }
      const key = crypto.randomUUID();
      const controller = new AbortController();
      update([
        ...current.current,
        { key, filename: file.name || "Image", controller },
      ]);
      void (async () => {
        try {
          const response = chunked
            ? null
            : await imageRequest("/v1/attachments", {
                method: "POST",
                body: file,
                signal: controller.signal,
                headers: {
                  "Content-Type": "application/octet-stream",
                  "X-Elfi-Request": "1",
                  "X-Elfi-Filename": encodeURIComponent(
                    file.name.slice(0, 120).toWellFormed(),
                  ),
                },
              });
          if (response && !response.ok) throw new Error("Upload failed");
          const raw: unknown = response
            ? await response.json()
            : await uploadChunks(file, controller.signal);
          if (typeof raw !== "object" || raw === null || !("data" in raw))
            throw new Error("Invalid upload");
          const data = raw.data;
          if (
            typeof data !== "object" ||
            data === null ||
            !("id" in data) ||
            !("filename" in data) ||
            typeof data.id !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(data.id) ||
            typeof data.filename !== "string"
          )
            throw new Error("Invalid upload");
          const saved = { id: data.id, filename: data.filename };
          if (!current.current.some((item) => item.key === key)) {
            discard(saved.id);
            return;
          }
          update(
            current.current.map((item) =>
              item.key === key
                ? { key, filename: saved.filename, saved, staged: true }
                : item,
            ),
          );
        } catch {
          if (controller.signal.aborted) return;
          update(current.current.filter((item) => item.key !== key));
          setError(
            "Image upload failed. Check the format or storage limit and try selecting it again.",
          );
        }
      })();
    }
  }
  function remove(key: string) {
    const item = current.current.find((image) => image.key === key);
    item?.controller?.abort();
    if (item?.staged && item.saved) discard(item.saved.id);
    update(current.current.filter((image) => image.key !== key));
  }
  return {
    items,
    error,
    add,
    remove,
    reset,
    uploading: items.some((item) => !item.saved),
    images: items.flatMap((item) => (item.saved ? [item.saved] : [])),
  };
}

export function ImagePicker({
  add,
  disabled,
}: {
  add: (files: File[]) => void;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        disabled={disabled}
        multiple
        accept="image/png,image/jpeg"
        onChange={(event) => {
          if (!disabled) add(Array.from(event.currentTarget.files ?? []));
          event.currentTarget.value = "";
        }}
      />
      <button
        type="button"
        className="assistant-action-button"
        title="Attach images"
        aria-label="Attach images"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
        >
          <path d="m8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9m-5 13 7-7" />
        </svg>
      </button>
    </>
  );
}

export function ImageDraftList({
  draft,
  disabled,
}: {
  draft: ReturnType<typeof useImageDraft>;
  disabled: boolean;
}) {
  return (
    <>
      {draft.items.length > 0 && (
        <ul className="chat-images image-drafts">
          {draft.items.map((item) => (
            <li key={item.key}>
              {item.saved ? (
                <ImageThumbnail image={item.saved} />
              ) : (
                <span role="status">Preparing {item.filename}</span>
              )}
              <button
                type="button"
                className="assistant-action-button image-remove"
                disabled={disabled}
                aria-label={`Remove ${item.filename}`}
                onClick={() => draft.remove(item.key)}
              >
                <span aria-hidden="true">&times;</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {draft.items.length > 0 && (
        <details className="attachment-disclosure">
          <summary>Image privacy</summary>
          <p>Images you submit are sent to SenseNova for analysis.</p>
        </details>
      )}
      {draft.error && (
        <p className="message-error" role="alert">
          {draft.error}
        </p>
      )}
    </>
  );
}

export function ImageThumbnail({ image }: { image: ChatImage }) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [open, setOpen] = useState(false);
  return unavailable ? (
    <span>{image.filename} unavailable</span>
  ) : (
    <>
      <button
        type="button"
        className="chat-image-button"
        aria-label={`View ${image.filename}`}
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <picture>
          <img
            src={path(image.id)}
            alt={image.filename}
            loading="lazy"
            onError={() => setUnavailable(true)}
          />
        </picture>
      </button>
      <dialog
        ref={dialog}
        className="chat-image-dialog"
        aria-labelledby={title}
        onClose={() => setOpen(false)}
      >
        <div>
          <span id={title}>{image.filename}</span>
          <button
            type="button"
            className="assistant-action-button"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
        </div>
        {open && (
          <picture>
            <img src={path(image.id)} alt={image.filename} />
          </picture>
        )}
      </dialog>
    </>
  );
}
