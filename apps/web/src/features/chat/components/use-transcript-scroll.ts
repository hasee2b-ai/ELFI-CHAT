import { useCallback, useLayoutEffect, useRef, useState } from "react";

const NEAR_BOTTOM = 48;
const AWAY_FROM_BOTTOM = 96;

export function useTranscriptScroll(hasMessages: boolean) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastTop = useRef(0);
  const visible = useRef(false);
  const [showJump, setShowJump] = useState(false);

  const updateJump = useCallback((next: boolean) => {
    if (visible.current === next) return;
    visible.current = next;
    setShowJump(next);
  }, []);

  const followLatest = useCallback(() => {
    following.current = true;
    const element = viewport.current;
    if (element) {
      lastTop.current = Math.max(
        0,
        element.scrollHeight - element.clientHeight,
      );
      element.scrollTop = lastTop.current;
    }
    updateJump(false);
  }, [updateJump]);

  function pauseFollowing() {
    following.current = false;
  }

  function trackScroll() {
    const element = viewport.current;
    if (!element) return;
    const top = element.scrollTop;
    const distance = element.scrollHeight - element.clientHeight - top;
    if (
      following.current &&
      top < lastTop.current &&
      distance > AWAY_FROM_BOTTOM
    )
      following.current = false;
    else if (!following.current && distance <= NEAR_BOTTOM)
      following.current = true;
    lastTop.current = top;
    updateJump(!following.current && distance > NEAR_BOTTOM);
  }

  useLayoutEffect(() => {
    const element = viewport.current;
    const inner = content.current;
    if (!element || !inner) return;

    const fit = () => {
      if (following.current) {
        followLatest();
      } else {
        const distance =
          element.scrollHeight - element.clientHeight - element.scrollTop;
        updateJump(distance > NEAR_BOTTOM);
      }
    };
    if (following.current) followLatest();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [hasMessages, followLatest, updateJump]);

  return {
    viewport,
    content,
    showJump,
    followLatest,
    pauseFollowing,
    trackScroll,
  };
}
