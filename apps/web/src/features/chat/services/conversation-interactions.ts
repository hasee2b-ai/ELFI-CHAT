import { parseConversationSummary } from "./local-chat-service";
import type { LocalConversationSummary } from "./local-chat-service";
import { accountPost } from "../../auth/client";

export interface ConversationResult extends LocalConversationSummary {
  snippet?: string;
}

async function request(path: string, signal?: AbortSignal) {
  const response = await fetch(path, {
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (response.status === 401)
    window.dispatchEvent(new Event("elfi-session-ended"));
  return response;
}

export async function searchConversations(
  query: string,
  signal: AbortSignal,
  cursor?: string,
) {
  const response = await accountPost(
    "/v1/conversations/search",
    { q: query, ...(cursor ? { cursor } : {}) },
    signal,
  );
  if (response.status === 401)
    window.dispatchEvent(new Event("elfi-session-ended"));
  if (!response.ok) throw new Error("Search is unavailable. Try again.");
  const body: unknown = await response.json();
  if (
    !body ||
    typeof body !== "object" ||
    !("data" in body) ||
    !body.data ||
    typeof body.data !== "object" ||
    !("items" in body.data) ||
    !Array.isArray(body.data.items)
  )
    throw new Error("Search results could not be read.");
  const items: ConversationResult[] = body.data.items.map((item: unknown) => ({
    ...parseConversationSummary(item),
    ...(item &&
    typeof item === "object" &&
    "snippet" in item &&
    typeof item.snippet === "string"
      ? { snippet: item.snippet }
      : {}),
  }));
  const nextCursor =
    "nextCursor" in body.data && typeof body.data.nextCursor === "string"
      ? body.data.nextCursor
      : undefined;
  return { items, nextCursor };
}

export async function downloadConversation(id: string, format: "md" | "txt") {
  const response = await request(
    `/v1/conversations/${encodeURIComponent(id)}/export?format=${format}`,
  );
  if (response.status === 413)
    throw new Error("This conversation exceeds the export limit.");
  if (!response.ok)
    throw new Error("The conversation could not be exported. Try again.");
  const fallback = `elfi-chat-conversation.${format}`;
  const encoded = response.headers
    .get("content-disposition")
    ?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const filename = encoded ? decodeURIComponent(encoded) : fallback;
  const url = URL.createObjectURL(await response.blob());
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = /[\\/\p{Cc}]/u.test(filename) ? fallback : filename;
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
