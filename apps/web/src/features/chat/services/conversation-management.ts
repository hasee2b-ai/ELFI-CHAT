import { accountPost } from "../../auth/client";
import { parseConversationSummary } from "./local-chat-service";

export type ConversationMutation =
  { title: string } | { pinned: boolean } | "delete";

export async function manageConversation(
  id: string,
  change: ConversationMutation,
) {
  const deleting = change === "delete";
  const response = await accountPost(
    `/v1/conversations/${encodeURIComponent(id)}/${deleting ? "delete" : "update"}`,
    deleting ? {} : change,
  ).catch(() => {
    throw new Error("The change could not be saved. Try again.");
  });
  if (response.status === 401) {
    window.dispatchEvent(new Event("elfi-session-ended"));
    throw new Error("Your session expired. Sign in again.");
  }
  if (response.status === 409 && deleting)
    throw new Error(
      "Stop the current response or wait for it to finish before deleting.",
    );
  if (response.status === 404)
    throw new Error("This conversation is no longer available.");
  if (!response.ok)
    throw new Error("The change could not be saved. Try again.");
  if (deleting) return null;
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || !("data" in body))
    throw new Error("The change could not be confirmed. Try again.");
  return parseConversationSummary(body.data);
}
