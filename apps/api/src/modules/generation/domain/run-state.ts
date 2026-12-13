export type RunStatus =
  | "pending"
  | "running"
  | "cancelling"
  | "completed"
  | "cancelled"
  | "failed"
  | "timed_out";

const transitions: Record<RunStatus, readonly RunStatus[]> = {
  pending: ["running", "cancelling", "failed", "timed_out"],
  running: ["cancelling", "completed", "failed", "timed_out"],
  cancelling: ["cancelled", "timed_out"],
  completed: [],
  cancelled: [],
  failed: [],
  timed_out: [],
};

export function isTerminal(status: RunStatus): boolean {
  return transitions[status].length === 0;
}

export class RunLifecycle {
  private current: RunStatus = "pending";

  get status(): RunStatus {
    return this.current;
  }

  transition(next: RunStatus): boolean {
    if (this.current === next) return false;
    if (!transitions[this.current].includes(next)) {
      throw new Error(`Invalid run transition: ${this.current} -> ${next}`);
    }
    this.current = next;
    return true;
  }

  requestCancellation(): boolean {
    if (isTerminal(this.current) || this.current === "cancelling") return false;
    this.transition("cancelling");
    return true;
  }
}
