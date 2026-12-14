// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LatticeLoader, formatLatticeDuration } from "./lattice-loader";

describe("generation lattice", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("uses a monotonic live timer without React timer rerenders and freezes on first text", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const view = render(<LatticeLoader status="working" startedAt={0} />);
    expect(screen.getByRole("status").textContent).toBe(
      "Thinking, in progress",
    );
    expect(view.container.querySelector(".lattice-timer")?.textContent).toBe(
      "0.0s",
    );
    now = 1250;
    act(() => vi.advanceTimersByTime(100));
    expect(view.container.querySelector(".lattice-timer")?.textContent).toBe(
      "1.3s",
    );
    view.rerender(<LatticeLoader status="done" startedAt={0} elapsed={1.25} />);
    expect(view.container.querySelector(".lattice-timer")?.textContent).toBe(
      "1.3s",
    );
    expect(screen.getByRole("status").textContent).toBe("Responded in");
    expect(vi.getTimerCount()).toBe(0);
    now = 9000;
    act(() => vi.advanceTimersByTime(2000));
    expect(view.container.querySelector(".lattice-timer")?.textContent).toBe(
      "1.3s",
    );
  });

  it("stops its timer on error, cancellation, and unmount", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    vi.spyOn(performance, "now").mockReturnValue(0);
    const view = render(<LatticeLoader status="working" startedAt={0} />);
    expect(vi.getTimerCount()).toBe(1);
    view.rerender(<LatticeLoader status="error" startedAt={0} elapsed={2} />);
    expect(screen.getByRole("status").textContent).toBe("Failed after");
    expect(vi.getTimerCount()).toBe(0);
    view.rerender(
      <LatticeLoader status="cancelled" startedAt={0} elapsed={2.4} />,
    );
    expect(screen.getByRole("status").textContent).toBe(
      "Generation stopped after",
    );
    expect(view.container.querySelector(".lattice-timer")?.textContent).toBe(
      "2.4s",
    );
    view.rerender(<LatticeLoader status="working" startedAt={0} />);
    expect(vi.getTimerCount()).toBe(1);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("supports typed custom patterns and formats long durations", () => {
    const view = render(
      <LatticeLoader
        status="done"
        startedAt={0}
        elapsed={62.3}
        grid={4}
        pattern={{ cells: [0, 1, null], lit: 0.35 }}
        shape="square"
      />,
    );
    expect(view.container.querySelectorAll(".lattice-cell")).toHaveLength(16);
    expect(view.container.querySelector(".lattice-timer")?.textContent).toBe(
      "1m 2.3s",
    );
    expect(formatLatticeDuration(0.04)).toBe("0.0s");
  });
});
