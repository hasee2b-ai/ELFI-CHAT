"use client";

// Adapted from React Bits LatticeLoader by David Haz (2026).
// MIT + Commons Clause License Condition v1.0. Notice: docs/third-party/REACT_BITS_LICENSE.md
import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";

export type LatticeStatus = "working" | "done" | "error" | "cancelled";
export type LatticeGridSize = 3 | 4;
export type LatticeCellShape = "round" | "square";
export type LatticePatternName =
  | "arrow"
  | "dots"
  | "ripple"
  | "spiral"
  | "orbit"
  | "snake"
  | "sweep"
  | "spin"
  | "rain"
  | "pulse";
export type LatticeLitFraction = 0.25 | 0.35 | 0.45 | 0.62;
export interface LatticePatternConfig {
  readonly cells: readonly (number | null)[];
  readonly loop?: number;
  readonly scale?: number;
  readonly lit?: LatticeLitFraction;
}
export type LatticePattern = LatticePatternName | LatticePatternConfig;
type LatticeCssProperties = CSSProperties & {
  "--ll-grid"?: number;
  "--ll-cell"?: string;
  "--ll-gap"?: string;
  "--ll-font"?: string;
  "--ll-cycle"?: string;
  "--ll-idle"?: number;
};

export interface LatticeLoaderProps {
  readonly status: LatticeStatus;
  readonly startedAt?: number;
  readonly elapsed?: number;
  readonly label?: string;
  readonly doneLabel?: string;
  readonly errorLabel?: string;
  readonly cancelledLabel?: string;
  readonly pattern?: LatticePattern;
  readonly grid?: LatticeGridSize;
  readonly shape?: LatticeCellShape;
  readonly cellSize?: number;
  readonly gap?: number;
  readonly fontSize?: number;
  readonly step?: number;
  readonly idleOpacity?: number;
  readonly glow?: boolean;
  readonly showTimer?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
}

const patterns: Record<
  LatticePatternName,
  Partial<Record<LatticeGridSize, LatticePatternConfig>>
> = {
  arrow: { 3: { cells: [1, 2, 3, 0, 1, 2, 1, 2, 3], loop: 7.2 } },
  dots: { 3: { cells: [0, 1, 2, 0, 1, 2, 0, 1, 2], loop: 3, scale: 2.4 } },
  ripple: { 3: { cells: [2, 1, 2, 1, 0, 1, 2, 1, 2], loop: 4.8, scale: 1.5 } },
  spiral: {
    3: {
      cells: [0, 1, 2, 7, 8, 3, 6, 5, 4],
      loop: 9,
      scale: 1.2,
      lit: 0.35,
    },
  },
  orbit: {
    3: { cells: [0, 1, 2, 7, null, 3, 6, 5, 4], loop: 8, scale: 1.2 },
    4: {
      cells: [0, 1, 2, 3, 11, null, null, 4, 10, null, null, 5, 9, 8, 7, 6],
      loop: 6,
      scale: 1.2,
      lit: 0.45,
    },
  },
  snake: {
    3: { cells: [0, 1, 2, 5, 4, 3, 6, 7, 8], loop: 9, lit: 0.35 },
    4: {
      cells: [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12],
      loop: 16,
      lit: 0.25,
    },
  },
  sweep: {
    4: {
      cells: [0, 1, 2, 3, 1, 2, 3, 4, 2, 3, 4, 5, 3, 4, 5, 6],
      loop: 5,
      lit: 0.45,
    },
  },
  spin: {
    4: {
      cells: [0, 0, 1, 1, 0, 0, 1, 1, 3, 3, 2, 2, 3, 3, 2, 2],
      loop: 4,
      scale: 1.6,
      lit: 0.35,
    },
  },
  rain: {
    4: {
      cells: [0, 2, 1, 3, 1, 3, 2, 4, 2, 4, 3, 5, 3, 5, 4, 6],
      loop: 4,
      scale: 1.2,
      lit: 0.35,
    },
  },
  pulse: {
    4: {
      cells: [2, 1, 1, 2, 1, 0, 0, 1, 1, 0, 0, 1, 2, 1, 1, 2],
      loop: 2.4,
      scale: 2.5,
      lit: 0.45,
    },
  },
};
const defaultPattern: Record<LatticeGridSize, LatticePatternName> = {
  3: "orbit",
  4: "sweep",
};
const marks: Record<
  LatticeGridSize,
  Record<Exclude<LatticeStatus, "working">, readonly number[]>
> = {
  3: { done: [2, 3, 5, 7], error: [0, 2, 4, 6, 8], cancelled: [1, 4, 7] },
  4: {
    done: [7, 8, 10, 13],
    error: [0, 3, 5, 6, 9, 10, 12, 15],
    cancelled: [1, 2, 5, 6, 9, 10, 13, 14],
  },
};

function resolvePattern(pattern: LatticePattern, grid: LatticeGridSize) {
  const chosen =
    typeof pattern === "string"
      ? (patterns[pattern][grid] ?? patterns[defaultPattern[grid]][grid])
      : pattern;
  const cells = Array.from(
    { length: grid * grid },
    (_, index) => chosen?.cells[index] ?? null,
  );
  const max = Math.max(0, ...cells.filter((cell) => cell !== null));
  return {
    cells,
    loop: chosen?.loop ?? max + 4.2,
    scale: chosen?.scale ?? 1,
    lit: chosen?.lit ?? 0.62,
  };
}

export function formatLatticeDuration(seconds: number): string {
  const safe = Math.max(0, seconds);
  if (safe < 60) return `${safe.toFixed(1)}s`;
  return `${Math.floor(safe / 60)}m ${(safe % 60).toFixed(1)}s`;
}

export function LatticeLoader({
  status,
  startedAt,
  elapsed,
  label = "Thinking",
  doneLabel = "Responded in",
  errorLabel = "Failed after",
  cancelledLabel = "Generation stopped after",
  pattern = "orbit",
  grid = 3,
  shape = "round",
  cellSize = 5,
  gap = 2,
  fontSize = 14,
  step = 90,
  idleOpacity = 0.15,
  glow = false,
  showTimer = true,
  className = "",
  style,
}: LatticeLoaderProps) {
  const timerRef = useRef<HTMLSpanElement>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const selected = resolvePattern(pattern, grid);
  const phaseLabel =
    status === "working"
      ? label
      : status === "done"
        ? doneLabel
        : status === "error"
          ? errorLabel
          : cancelledLabel;
  const css: LatticeCssProperties = {
    "--ll-grid": grid,
    "--ll-cell": `${cellSize}px`,
    "--ll-gap": `${gap}px`,
    "--ll-font": `${fontSize}px`,
    "--ll-cycle": `${Math.round(selected.loop * step * selected.scale)}ms`,
    "--ll-idle": idleOpacity,
    ...style,
  };

  useEffect(() => {
    if (intervalRef.current !== null) clearInterval(intervalRef.current);
    intervalRef.current = null;
    const paint = (seconds: number) => {
      if (timerRef.current)
        timerRef.current.textContent = formatLatticeDuration(seconds);
    };
    if (status !== "working") {
      paint(elapsed ?? 0);
      return;
    }
    if (startedAt === undefined) return;
    paint((performance.now() - startedAt) / 1000);
    intervalRef.current = setInterval(
      () => paint((performance.now() - startedAt) / 1000),
      100,
    );
    return () => {
      if (intervalRef.current !== null) clearInterval(intervalRef.current);
      intervalRef.current = null;
    };
  }, [status, startedAt, elapsed]);

  return (
    <span
      className={`lattice-loader ${className}`.trim()}
      data-status={status}
      data-shape={shape}
      data-glow={glow ? "true" : "false"}
      style={css}
    >
      <span className="lattice-grid" aria-hidden="true">
        {selected.cells.map((unit, index) => (
          <span
            key={index}
            className={`lattice-cell ${unit === null ? "lattice-hole" : "lattice-lit"}`}
            data-lit={Math.round(selected.lit * 100)}
            data-mark={
              status !== "working" && marks[grid][status].includes(index)
                ? "true"
                : undefined
            }
            style={
              unit === null
                ? undefined
                : {
                    animationDelay: `${Math.round(unit * step * selected.scale)}ms`,
                  }
            }
          />
        ))}
      </span>
      <span className="lattice-label" aria-hidden="true">
        {phaseLabel}
      </span>
      {showTimer && (
        <span className="lattice-timer" ref={timerRef} aria-hidden="true">
          {formatLatticeDuration(elapsed ?? 0)}
        </span>
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {status === "working" ? `${label}, in progress` : phaseLabel}
      </span>
    </span>
  );
}
