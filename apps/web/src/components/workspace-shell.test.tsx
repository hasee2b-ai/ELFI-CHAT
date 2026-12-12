import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceShell } from "./workspace-shell";

describe("workspace shell", () => {
  it("renders an honest empty state with accessible navigation and theme choices", () => {
    const html = renderToStaticMarkup(createElement(WorkspaceShell));
    expect(html).toContain("ELFI CHAT");
    expect(html).toContain('aria-label="Conversation navigation"');
    expect(html).toContain(
      "Conversations will appear here when chat is available.",
    );
    expect(html).toContain(
      '<option value="system" selected="">System</option>',
    );
    expect(html).not.toContain("Send message");
    expect(html).toContain("Make room for curiosity.");
    expect(html).toContain('aria-label="Collapse sidebar"');
    expect(html).toContain('href="#main-content"');
  });
});
