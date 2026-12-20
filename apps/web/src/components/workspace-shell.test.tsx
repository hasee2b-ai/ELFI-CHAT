import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceShell } from "./workspace-shell";

describe("workspace shell", () => {
  it("renders an honest empty state with accessible navigation and theme choices", () => {
    const html = renderToStaticMarkup(createElement(WorkspaceShell));
    expect(html).toContain("ELFI CHAT");
    expect(html).toContain('aria-label="Conversation navigation"');
    expect(html).toContain("No conversations yet.");
    expect(html).toContain('aria-label="Switch to dark mode"');
    expect(html).not.toContain('aria-label="Appearance options"');
    expect(html).toContain("System appearance");
    expect(html).toContain('aria-label="Send message" disabled=""');
    expect(html).toContain("AI responses aren&#x27;t available yet");
    expect(html).toContain("Make room for curiosity.");
    expect(html).toContain('aria-label="Collapse sidebar"');
    expect(html).toContain('href="#main-content"');
  });
});
