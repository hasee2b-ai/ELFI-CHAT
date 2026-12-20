"use client";

import { useEffect, useId, useRef, useState } from "react";

export function AccountMenu({
  email,
  onLogout,
  systemAppearance,
  onSystemAppearance,
}: {
  email: string;
  onLogout: () => void;
  systemAppearance: boolean;
  onSystemAppearance: () => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  return (
    <div
      className="account-menu"
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <button
        ref={trigger}
        className="account-trigger"
        type="button"
        aria-label="Account options"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((current) => !current)}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="8" r="3.25" />
          <path d="M5.5 19a6.5 6.5 0 0 1 13 0" />
        </svg>
      </button>
      <div id={id} className="account-dropdown" hidden={!open}>
        <div className="account-identity">
          <p className="account-label">Signed in as</p>
          <p className="account-email">{email}</p>
        </div>
        <button
          type="button"
          className="system-appearance"
          aria-pressed={systemAppearance}
          onClick={() => {
            onSystemAppearance();
            setOpen(false);
            trigger.current?.focus();
          }}
        >
          System appearance
        </button>
        <button type="button" className="account-signout" onClick={onLogout}>
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M10 4H5v16h5m4-12 4 4-4 4m-5-4h9" />
          </svg>
          Sign out
        </button>
      </div>
    </div>
  );
}
