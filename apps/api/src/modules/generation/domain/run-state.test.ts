import { describe, expect, it } from "vitest";
import { RunLifecycle, isTerminal } from "./run-state.js";

describe("run lifecycle", () => {
  it("allows pending, running, and completed in order", () => {
    const run = new RunLifecycle();
    expect(run.status).toBe("pending");
    expect(run.transition("running")).toBe(true);
    expect(run.transition("completed")).toBe(true);
    expect(isTerminal(run.status)).toBe(true);
    expect(run.requestCancellation()).toBe(false);
    expect(() => run.transition("running")).toThrow("Invalid run transition");
  });

  it("makes repeated cancellation safe and rejects invalid terminal changes", () => {
    const run = new RunLifecycle();
    expect(run.requestCancellation()).toBe(true);
    expect(run.requestCancellation()).toBe(false);
    run.transition("cancelled");
    expect(() => run.transition("completed")).toThrow("Invalid run transition");
  });

  it("permits timeout from a cancellation in progress", () => {
    const run = new RunLifecycle();
    run.transition("running");
    run.requestCancellation();
    run.transition("timed_out");
    expect(isTerminal(run.status)).toBe(true);
  });
});
