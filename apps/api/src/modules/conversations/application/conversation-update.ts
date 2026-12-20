import type { ConversationUpdate } from "./contracts.js";

export function parseConversationUpdate(
  body: unknown,
): ConversationUpdate | undefined {
  if (!body || typeof body !== "object" || Object.keys(body).length !== 1)
    return;
  if ("pinned" in body && typeof body.pinned === "boolean")
    return { pinned: body.pinned };
  if ("title" in body && typeof body.title === "string") {
    const title = body.title.trim();
    if (
      title &&
      Array.from(title).length <= 120 &&
      !/[\p{Cc}\uD800-\uDFFF]/u.test(title)
    )
      return { title };
  }
}
