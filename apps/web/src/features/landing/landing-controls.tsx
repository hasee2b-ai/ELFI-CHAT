"use client";

import { useEffect, useRef, useState } from "react";
import { AppearanceControl } from "../../components/appearance-control";
import type { Theme } from "../../components/appearance-control";
import { LandingIcon } from "./landing-icon";
import { models, reasoning, sections } from "./landing-content";

export function LandingAppearance() {
  const [theme, setTheme] = useState<Theme>("system");

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const stored = document.documentElement.dataset.theme;
      if (stored === "light" || stored === "dark") setTheme(stored);
    });
    return () => {
      active = false;
    };
  }, []);

  function change(value: Theme) {
    setTheme(value);
    if (value === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = value;
    try {
      if (value === "system") localStorage.removeItem("elfi-theme");
      else localStorage.setItem("elfi-theme", value);
    } catch {
      // The active appearance still works when storage is unavailable.
    }
  }

  return (
    <div className="landing-appearance">
      <AppearanceControl theme={theme} onChange={change} />
      {theme !== "system" && (
        <button
          className="landing-system"
          onClick={() => change("system")}
          type="button"
        >
          Use system appearance
        </button>
      )}
    </div>
  );
}

export function LandingMobileNav({
  action,
}: {
  action?: { href: string; label: string };
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <div
      className="landing-mobile-nav"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="landing-nav-toggle"
        aria-label={open ? "Close navigation" : "Open navigation"}
        aria-controls="landing-mobile-links"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <LandingIcon name={open ? "close" : "menu"} />
      </button>
      <nav
        id="landing-mobile-links"
        aria-label="Mobile navigation"
        hidden={!open}
      >
        {sections.map(({ id, label }) => (
          <a key={id} href={`#${id}`} onClick={() => setOpen(false)}>
            {label}
          </a>
        ))}
        {action && <a href={action.href}>{action.label}</a>}
      </nav>
    </div>
  );
}

export function ReasoningDemo() {
  const [model, setModel] = useState<0 | 1>(0);
  const [level, setLevel] = useState<(typeof reasoning)[number]>(reasoning[2]);
  const modelLevels: readonly string[] = models[model].levels;
  return (
    <div className="landing-reason-demo">
      <fieldset className="landing-model-switch">
        <legend className="sr-only">Example model</legend>
        {models.map(({ short }, index) => (
          <label key={short}>
            <input
              type="radio"
              name="landing-model"
              checked={model === index}
              onChange={() => {
                setModel(index === 0 ? 0 : 1);
                const available: readonly string[] =
                  models[index === 0 ? 0 : 1].levels;
                if (!available.includes(level.name)) setLevel(reasoning[1]);
              }}
            />
            {short}
          </label>
        ))}
      </fieldset>
      <fieldset className="landing-levels">
        <legend className="sr-only">Example reasoning level</legend>
        {reasoning
          .filter(({ name }) => modelLevels.includes(name))
          .map((option) => (
            <label key={option.name}>
              <input
                type="radio"
                name="landing-level"
                checked={level.name === option.name}
                onChange={() => setLevel(option)}
              />
              {option.name}
            </label>
          ))}
      </fieldset>
      <div className="landing-reason-answer" aria-live="polite">
        <LandingIcon name="layers" />
        <div>
          <strong>{level.detail}</strong>
          <p>{level.example}</p>
        </div>
      </div>
    </div>
  );
}
