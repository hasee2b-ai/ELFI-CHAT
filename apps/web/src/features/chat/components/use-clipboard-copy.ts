import { useEffect, useRef, useState } from "react";

type CopyFeedback = "idle" | "copied" | "failed";

export function useClipboardCopy(text: string, successDurationMs?: number) {
  const [feedback, setFeedback] = useState<CopyFeedback>("idle");
  const pending = useRef<symbol | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      pending.current = null;
      clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    if (pending.current !== null) return;
    const attempt = Symbol();
    pending.current = attempt;
    clearTimeout(timer.current);

    let result: CopyFeedback = "failed";
    try {
      const clipboard = navigator.clipboard;
      if (typeof clipboard?.writeText === "function") {
        await clipboard.writeText(text);
        result = "copied";
      }
    } catch {
      // Permission and platform failures use the same user-facing feedback.
    }

    if (pending.current !== attempt) return;
    pending.current = null;
    setFeedback(result);
    if (result === "copied" && successDurationMs !== undefined) {
      timer.current = setTimeout(() => setFeedback("idle"), successDurationMs);
    }
  }

  return { copy, feedback };
}
