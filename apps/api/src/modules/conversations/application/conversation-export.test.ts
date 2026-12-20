import { expect, it } from "vitest";
import {
  exportDisposition,
  serializeConversationExport,
} from "./conversation-export.js";

it("keeps Unicode, markdown, tables, fences and partial labels in chronological order", () => {
  const content = "| A | B |\n| - | - |\n| 1 | 2 |\n\n```js\nconst x = 1;\n```";
  const conversation = {
    title: "Notes 日本語",
    createdAt: new Date(0),
    lastActivityAt: new Date(4000),
    messages: [
      { role: "USER" as const, content: "Keep this first" },
      {
        role: "ASSISTANT" as const,
        content,
        outcome: "failed, partial response",
      },
    ],
  };
  for (const format of ["md", "txt"] as const) {
    const output = serializeConversationExport(conversation, format);
    expect(output).toContain(content);
    expect(output).toContain("Notes 日本語");
    expect(output).toContain("Assistant (failed, partial response)");
    expect(output.indexOf("Keep this first")).toBeLessThan(
      output.indexOf(content),
    );
  }
});

it("provides a fixed ASCII fallback and a safe encoded Unicode filename", () => {
  const header = exportDisposition("../日本語\r\n", "md");
  expect(header).toContain('filename="elfi-chat-conversation.md"');
  expect(header).toContain(encodeURIComponent("日本語"));
  expect(header).not.toMatch(/[\r\n/\\]/);
});
