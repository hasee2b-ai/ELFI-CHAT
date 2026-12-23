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
        aria-describedby={`${id}-email`}
        aria-expanded={open}
        aria-controls={id}
        title={email}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="account-avatar" aria-hidden="true">
          {Array.from(email)[0]?.toUpperCase()}
        </span>
        <span className="account-trigger-email" id={`${id}-email`}>
          {email}
        </span>
        <svg
          className="account-chevron"
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="m4 6 4 4 4-4" />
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
