"use client";

import { useId, useRef, useState } from "react";
import { reasoningOptions } from "../reasoning";
import type { ReasoningEffort } from "../reasoning";

export function ReasoningSelector({
  values,
  value,
  onChange,
}: {
  values: readonly ReasoningEffort[];
  value: ReasoningEffort;
  onChange: (value: ReasoningEffort) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  function positionMenu(button: HTMLButtonElement) {
    const box = button.getBoundingClientRect();
    const panel = menu.current;
    if (!panel) return;
    const below = innerHeight - box.bottom;
    const above = box.top >= Math.min(300, below);
    panel.style.left = `${Math.max(8, Math.min(box.left, innerWidth - 304))}px`;
    panel.style.top = above ? "auto" : `${box.bottom + 6}px`;
    panel.style.bottom = above ? `${innerHeight - box.top + 6}px` : "auto";
    panel.style.maxHeight = `${Math.max(32, (above ? box.top : below) - 14)}px`;
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="reasoning-trigger"
        aria-label={`Reasoning effort: ${reasoningOptions[value].label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        popoverTarget={id}
        onClick={(event) => positionMenu(event.currentTarget)}
      >
        {reasoningOptions[value].label}
        <svg
          viewBox="0 0 16 16"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      <div
        id={id}
        ref={menu}
        popover="auto"
        role="menu"
        aria-label="Reasoning effort"
        className="reasoning-menu"
        onToggle={(event) => {
          const visible = event.currentTarget.matches(":popover-open");
          setOpen(visible);
          if (visible)
            event.currentTarget
              .querySelector<HTMLButtonElement>('[aria-checked="true"]')
              ?.focus();
        }}
        onKeyDown={(event) => {
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              "[role=menuitemradio]",
            ),
          );
          const index = items.findIndex(
            (item) => item === document.activeElement,
          );
          const last = items.length - 1;
          if (event.key === "Escape" || event.key === "Tab") {
            event.currentTarget.hidePopover();
            trigger.current?.focus();
            if (event.key === "Escape") event.preventDefault();
            return;
          }
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? last
                : event.key === "ArrowDown"
                  ? (index + 1) % items.length
                  : event.key === "ArrowUp"
                    ? (index + last) % items.length
                    : undefined;
          if (next !== undefined) {
            event.preventDefault();
            items[next]?.focus();
          }
        }}
      >
        <div className="reasoning-menu-heading">Reasoning effort</div>
        {values.map((option) => (
          <button
            key={option}
            type="button"
            role="menuitemradio"
            tabIndex={-1}
            aria-checked={option === value}
            aria-labelledby={`${id}-${option}-label`}
            aria-describedby={`${id}-${option}-description`}
            onClick={() => {
              onChange(option);
              menu.current?.hidePopover();
              trigger.current?.focus();
            }}
          >
            <span id={`${id}-${option}-label`}>
              {reasoningOptions[option].label}
            </span>
            {option === value && (
              <span className="reasoning-check" aria-hidden="true">
                ✓
              </span>
            )}
            <small id={`${id}-${option}-description`}>
              {reasoningOptions[option].description}
            </small>
          </button>
        ))}
      </div>
    </>
  );
}
