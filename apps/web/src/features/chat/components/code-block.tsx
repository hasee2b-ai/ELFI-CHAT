"use client";

import { useState } from "react";
import { createLowlight } from "lowlight";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import json from "highlight.js/lib/languages/json";
import python from "highlight.js/lib/languages/python";

const lowlight = createLowlight({ javascript, typescript, json, python });
lowlight.registerAlias({
  javascript: ["js"],
  typescript: ["ts", "tsx"],
  python: ["py"],
});

type Token = ReturnType<typeof lowlight.highlight>["children"][number];

function renderToken(node: Token, key: number): React.ReactNode {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return null;
  const names = node.properties.className;
  const className = Array.isArray(names)
    ? names.filter((name): name is string => typeof name === "string").join(" ")
    : undefined;
  return (
    <span className={className} key={key}>
      {node.children.map((child, index) => renderToken(child, index))}
    </span>
  );
}

export function CodeBlock({
  code,
  language,
}: {
  code: string;
  language?: string;
}) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const safeLanguage = language?.toLowerCase();
  const tokens =
    safeLanguage && lowlight.registered(safeLanguage)
      ? lowlight.highlight(safeLanguage, code).children
      : null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <div className="code-block">
      <div className="code-toolbar">
        <span>{safeLanguage || "Code"}</span>
        <button type="button" onClick={copy} aria-label="Copy code">
          {copyState === "copied"
            ? "Copied"
            : copyState === "failed"
              ? "Copy failed"
              : "Copy"}
        </button>
      </div>
      <pre tabIndex={0}>
        <code>
          {tokens
            ? tokens.map((node, index) => renderToken(node, index))
            : code}
        </code>
      </pre>
      <span className="sr-only" role="status">
        {copyState === "copied"
          ? "Code copied to clipboard"
          : copyState === "failed"
            ? "Could not copy code"
            : ""}
      </span>
    </div>
  );
}
