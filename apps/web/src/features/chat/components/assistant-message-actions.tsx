"use client";

import { useClipboardCopy } from "./use-clipboard-copy";

export function AssistantMessageActions({
  content,
  onRegenerate,
}: {
  content: string;
  onRegenerate?: () => void;
}) {
  const { copy, feedback } = useClipboardCopy(content, 2000);

  return (
    <div className="assistant-message-actions" data-copy-feedback={feedback}>
      {content.trim().length > 0 && (
        <button
          type="button"
          className="assistant-action-button assistant-copy-button"
          aria-label="Copy response"
          title="Copy response"
          onClick={copy}
        >
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {feedback === "copied" ? (
              <path d="m5 12 4 4L19 6" />
            ) : (
              <>
                <rect x="8" y="8" width="12" height="12" rx="2" />
                <path d="M16 4H6a2 2 0 0 0-2 2v10" />
              </>
            )}
          </svg>
        </button>
      )}
      {onRegenerate && (
        <button
          type="button"
          className="assistant-action-button"
          aria-label="Regenerate response"
          title="Regenerate response"
          onClick={onRegenerate}
        >
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M20 7v5h-5M4.2 15a8 8 0 0 0 14.5 2M20 12A8 8 0 0 0 5.3 7" />
          </svg>
        </button>
      )}
      <span role="status" className="assistant-copy-feedback">
        {feedback === "copied"
          ? "Copied"
          : feedback === "failed"
            ? "Copy failed. Try again."
            : ""}
      </span>
    </div>
  );
}
