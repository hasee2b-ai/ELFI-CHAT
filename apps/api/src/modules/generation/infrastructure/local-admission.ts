import { GenerationError } from "../application/generation-error.js";
import type { GenerationLimits } from "../application/validation.js";
import type { RunAdmission } from "../application/contracts.js";

interface Entry {
  readonly fingerprint: string;
  expiresAt: number;
  active: boolean;
}

/** Process-local guard only. Durable, owner-scoped enforcement belongs to later phases. */
export class LocalAdmission implements RunAdmission {
  private readonly entries = new Map<string, Entry>();
  private readonly quotas = new Map<string, { at: number }[]>();
  private active = 0;

  constructor(
    private readonly limits: GenerationLimits,
    private readonly now: () => number = () => performance.now(),
    private readonly enforceRollingQuota = true,
  ) {}

  get activeCount(): number {
    return this.active;
  }

  reserve(
    principal: string,
    key: string,
    fingerprint: string,
  ): (accepted?: boolean) => void {
    const now = this.now();
    this.prune(now);
    const scope = JSON.stringify([principal, key]);
    const existing = this.entries.get(scope);
    if (existing) {
      throw new GenerationError(
        existing.fingerprint === fingerprint
          ? "DUPLICATE_REQUEST"
          : "IDEMPOTENCY_CONFLICT",
      );
    }
    if (this.active >= this.limits.maxConcurrent)
      throw new GenerationError("CONCURRENCY_LIMIT");
    const requests = this.enforceRollingQuota
      ? (this.quotas.get(principal) ?? [])
      : undefined;
    const oldest = requests?.[0]?.at;
    if (
      requests &&
      oldest !== undefined &&
      requests.length >= this.limits.maxRequestsPerWindow
    )
      throw new GenerationError(
        "QUOTA_EXCEEDED",
        Math.ceil((oldest + this.limits.quotaWindowMs - now) / 1_000),
      );
    if (
      this.entries.size >= this.limits.maxEntries ||
      (requests &&
        !this.quotas.has(principal) &&
        this.quotas.size >= this.limits.maxEntries)
    ) {
      throw new GenerationError("CAPACITY_EXCEEDED");
    }
    const entry = {
      fingerprint,
      expiresAt: now + this.limits.idempotencyTtlMs,
      active: true,
    };
    this.entries.set(scope, entry);
    const charge = { at: now };
    if (requests) {
      requests.push(charge);
      this.quotas.set(principal, requests);
    }
    this.active++;
    let released = false;
    return (accepted = true) => {
      if (!released) {
        released = true;
        this.active--;
        entry.active = false;
        entry.expiresAt = this.now() + this.limits.idempotencyTtlMs;
      }
      if (!accepted) {
        if (this.entries.get(scope) === entry) this.entries.delete(scope);
        const retained = this.quotas
          .get(principal)
          ?.filter((item) => item !== charge);
        if (retained?.length) this.quotas.set(principal, retained);
        else this.quotas.delete(principal);
      }
    };
  }

  private prune(now: number): void {
    for (const [scope, entry] of this.entries) {
      if (!entry.active && entry.expiresAt <= now) this.entries.delete(scope);
    }
    for (const [principal, requests] of this.quotas) {
      const recent = requests.filter(
        ({ at }) => at > now - this.limits.quotaWindowMs,
      );
      if (recent.length) this.quotas.set(principal, recent);
      else this.quotas.delete(principal);
    }
  }
}
