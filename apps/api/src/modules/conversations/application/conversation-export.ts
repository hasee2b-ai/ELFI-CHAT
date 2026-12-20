export const exportLimits = {
  messages: 2000,
  contentBytes: 2_000_000,
} as const;

export type ExportFormat = "md" | "txt";

export interface ExportConversation {
  title: string;
  createdAt: Date;
  lastActivityAt: Date;
  messages: {
    role: "USER" | "ASSISTANT";
    content: string;
    outcome?: string;
    attachments?: string[];
  }[];
}

export function serializeConversationExport(
  conversation: ExportConversation,
  format: ExportFormat,
) {
  const markdown = format === "md";
  // Strip line separators from headings while leaving each saved message verbatim.
  const title = conversation.title.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ");
  const header = [
    markdown ? "# ELFI CHAT" : "ELFI CHAT",
    markdown ? `## ${title.replace(/[\\`*_[\]<>#]/g, "\\$&")}` : title,
    `Created: ${conversation.createdAt.toISOString()}`,
    `Last activity: ${conversation.lastActivityAt.toISOString()}`,
    "Persisted snapshot. Unsaved streaming content is omitted.",
  ].join("\n\n");
  const messages = conversation.messages.map(
    ({ role, content, outcome, attachments }) => {
      const label = `${role === "USER" ? "User" : "Assistant"}${outcome ? ` (${outcome})` : ""}`;
      return `${markdown ? "### " : ""}${label}\n\n${content}${attachments?.map((name) => `\n\n[Image attachment: ${name}]`).join("") ?? ""}`;
    },
  );
  return [header, ...messages].join("\n\n---\n\n") + "\n";
}

export function exportDisposition(title: string, format: ExportFormat): string {
  const slug = Array.from(
    title
      .normalize("NFC")
      .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
      .replace(/^-+|-+$/g, ""),
  )
    .slice(0, 64)
    .join("")
    .replace(/-+$/, "");
  const name = `elfi-chat-${slug || "conversation"}.${format}`;
  return `attachment; filename="elfi-chat-conversation.${format}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
