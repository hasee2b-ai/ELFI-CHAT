"use client";

import { useEffect, useRef, useState } from "react";

export type Theme = "system" | "light" | "dark";

export function AppearanceControl({
  theme,
  onChange,
}: {
  theme: Theme;
  onChange: (theme: Theme) => void;
}) {
  const [systemDark, setSystemDark] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const transitioning = useRef(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(media.matches);
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      update();
      setReady(true);
    });
    media.addEventListener("change", update);
    return () => {
      active = false;
      media.removeEventListener("change", update);
    };
  }, []);

  const resolvedDark = theme === "dark" || (theme === "system" && systemDark);

  function toggle() {
    if (transitioning.current) return;
    const next: Theme = resolvedDark ? "light" : "dark";
    const button = toggleRef.current;
    if (
      !button ||
      typeof document.startViewTransition !== "function" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      onChange(next);
      return;
    }
    const box = button.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    const from = `circle(0px at ${x}px ${y}px)`;
    const to = `circle(${radius}px at ${x}px ${y}px)`;
    transitioning.current = true;
    const root = document.documentElement;
    root.style.setProperty("--theme-reveal-origin", from);
    root.dataset.themeTransition = "active";
    try {
      const transition = document.startViewTransition(() => onChange(next));
      void transition.ready
        .then(() => {
          root.animate(
            { clipPath: [from, to] },
            {
              duration: 380,
              easing: "ease-in-out",
              pseudoElement: "::view-transition-new(root)",
            },
          );
        })
        .catch(() => undefined);
      void transition.finished
        .finally(() => {
          transitioning.current = false;
          delete root.dataset.themeTransition;
          root.style.removeProperty("--theme-reveal-origin");
        })
        .catch(() => undefined);
    } catch {
      transitioning.current = false;
      delete root.dataset.themeTransition;
      root.style.removeProperty("--theme-reveal-origin");
      onChange(next);
    }
  }

  return (
    <div className="appearance-control">
      <button
        ref={toggleRef}
        className="theme-toggle"
        type="button"
        aria-label={
          resolvedDark ? "Switch to light mode" : "Switch to dark mode"
        }
        title={resolvedDark ? "Switch to light mode" : "Switch to dark mode"}
        onClick={toggle}
      >
        <span className="theme-icon" data-ready={ready} aria-hidden="true">
          {resolvedDark ? (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            >
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
            </svg>
          ) : (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            >
              <path d="M20.3 15.7A8.5 8.5 0 0 1 8.3 3.7 8.5 8.5 0 1 0 20.3 15.7Z" />
            </svg>
          )}
        </span>
      </button>
    </div>
  );
}
