import React, { Children, isValidElement } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "./code-block";

function safeHref(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value, "https://elfi.invalid");
    if (
      url.protocol === "https:" ||
      url.protocol === "http:" ||
      url.protocol === "mailto:"
    )
      return value;
  } catch {
    /* Invalid links render as text. */
  }
  return undefined;
}

export function AssistantMarkdown({ content }: { content: string }) {
  return (
    <div className="assistant-markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          img: () => null,
          a: ({ href, children }) => {
            const safe = safeHref(href);
            return safe ? (
              <a href={safe} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            );
          },
          pre: ({ children }) => {
            const child = Children.toArray(children)[0];
            if (
              isValidElement<{
                className?: string;
                children?: React.ReactNode;
              }>(child) &&
              typeof child.props.children === "string"
            ) {
              const language = child.props.className?.match(
                /^language-([a-zA-Z0-9+#-]+)$/,
              )?.[1];
              return (
                <CodeBlock
                  code={child.props.children.replace(/\n$/, "")}
                  language={language}
                />
              );
            }
            return <pre>{children}</pre>;
          },
        }}
      >
        {content}
      </Markdown>
    </div>
  );
}
