import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistantMarkdown } from "./assistant-markdown";

describe("assistant Markdown security", () => {
  it("renders structured content without executable HTML, unsafe links, or remote images", () => {
    const content =
      "# Guide\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>\n\n[bad](javascript:alert%281%29) [good](https://example.com) ![remote](https://example.com/image.png)";
    const html = renderToStaticMarkup(<AssistantMarkdown content={content} />);
    expect(html).toContain("<table>");
    expect(html).toContain("<h1>Guide</h1>");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<img");
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("renders fenced code with an accessible copy action", () => {
    const html = renderToStaticMarkup(
      <AssistantMarkdown content={"```javascript\nconst answer = 42;\n```"} />,
    );
    expect(html).toContain('aria-label="Copy code"');
    expect(html).toContain('class="hljs-keyword">const</span> answer');
  });
});
