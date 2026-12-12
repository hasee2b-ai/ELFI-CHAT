"use client";

import { useEffect, useRef, useState } from "react";
import type { ChatMessage, ChatService, GenerationState } from "../types";
import { MessageComposer } from "./message-composer";
import { MessageTranscript } from "./message-transcript";

export function ChatWorkspace({
  service,
  resetVersion,
}: {
  service?: ChatService;
  resetVersion: number;
}) {
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [generation, setGeneration] = useState<GenerationState>({
    status: "idle",
  });
  const pending = useRef(false);
  const previousReset = useRef(resetVersion);

  useEffect(() => {
    if (previousReset.current === resetVersion) return;
    previousReset.current = resetVersion;
    if (!pending.current) {
      setMessages([]);
      setGeneration({ status: "idle" });
    }
  }, [resetVersion]);

  async function submit() {
    if (!service || pending.current || !draft.trim()) return;
    pending.current = true;
    const text = draft;
    const messageId = crypto.randomUUID();
    setMessages((current) => [
      ...current,
      { id: messageId, role: "user", content: text, status: "completed" },
    ]);
    setDraft("");
    setGeneration({ status: "submitting", messageId });
    try {
      await service.submit(text, (event) => {
        if (event.type === "delta") {
          setGeneration({ status: "streaming", messageId: event.messageId });
          setMessages((current) => {
            const existing = current.find(
              (item) => item.id === event.messageId,
            );
            return existing
              ? current.map((item) =>
                  item.id === event.messageId && item.role === "assistant"
                    ? { ...item, content: item.content + event.content }
                    : item,
                )
              : [
                  ...current,
                  {
                    id: event.messageId,
                    role: "assistant",
                    content: event.content,
                    status: "streaming",
                  },
                ];
          });
        } else {
          const status =
            event.type === "completed"
              ? "completed"
              : event.type === "interrupted"
                ? "interrupted"
                : "failed";
          setMessages((current) =>
            current.some((item) => item.id === event.messageId)
              ? current.map((item) =>
                  item.id === event.messageId && item.role === "assistant"
                    ? { ...item, status }
                    : item,
                )
              : [
                  ...current,
                  {
                    id: event.messageId,
                    role: "assistant",
                    content: "",
                    status,
                  },
                ],
          );
          setGeneration(
            event.type === "completed"
              ? { status: "completed", messageId: event.messageId }
              : {
                  status: "failed",
                  messageId: event.messageId,
                  reason: event.reason,
                },
          );
        }
      });
    } catch {
      setMessages((current) => {
        const partial = current.findLast(
          (item) => item.role === "assistant" && item.status === "streaming",
        );
        return partial
          ? current.map((item) =>
              item.id === partial.id && item.role === "assistant"
                ? { ...item, status: "failed" }
                : item,
            )
          : [
              ...current,
              {
                id: `failed-${messageId}`,
                role: "assistant",
                content: "",
                status: "failed",
              },
            ];
      });
      setGeneration({
        status: "failed",
        messageId,
        reason: "Response could not be completed",
      });
    } finally {
      pending.current = false;
    }
  }

  return (
    <div
      className={`chat-workspace ${messages.length ? "chat-active" : "chat-empty"}`}
    >
      {messages.length ? (
        <div className="transcript-scroll">
          <MessageTranscript messages={messages} />
        </div>
      ) : (
        <div className="chat-welcome">
          <svg className="welcome-mark" viewBox="0 0 32 32" aria-hidden="true">
            <path d="M4 5h24M4 16h17M4 27h24M4 5v22" />
            <path d="M23 16h5" className="brand-mark-accent" />
          </svg>
          <h1>Make room for curiosity.</h1>
          <p>A clear space for the questions worth asking.</p>
        </div>
      )}
      <MessageComposer
        value={draft}
        onChange={setDraft}
        onSubmit={() => {
          void submit();
        }}
        available={Boolean(service)}
        busy={
          generation.status === "submitting" ||
          generation.status === "streaming" ||
          generation.status === "cancelling"
        }
      />
    </div>
  );
}
