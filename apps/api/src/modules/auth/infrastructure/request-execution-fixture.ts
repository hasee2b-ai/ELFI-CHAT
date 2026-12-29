import { setTimeout } from "node:timers/promises";
import type { AIProvider } from "../../generation/application/contracts.js";
import { createSenseNovaCatalog } from "../../generation/infrastructure/sensenova-catalog.js";

const flashLite = "sensenova-6.8-flash-lite";
export const syntheticCatalog = createSenseNovaCatalog(
  flashLite,
  "international",
  true,
  true,
);

export function syntheticDelay(values: NodeJS.ProcessEnv): number {
  const value = values.ELFI_AUTH_REQUEST_FIXTURE_DELAY_MS ?? "100";
  if (!/^\d{1,5}$/.test(value) || Number(value) > 30_000)
    throw new Error("Invalid request-scoped fixture timing");
  return Number(value);
}

export function syntheticDailyLimit(values: NodeJS.ProcessEnv): number {
  const value = values.ELFI_AUTH_DAILY_CEILING ?? "10";
  if (!/^[1-9]\d{0,3}$/.test(value))
    throw new Error("Invalid synthetic daily admission limit");
  return Number(value);
}

/** Sealed disposable fixture. Work consists exclusively of abortable local timers and fixed events. */
export class RequestExecutionFixture implements AIProvider {
  readonly id = "request-scoped-synthetic";
  private signal?: AbortSignal;
  private ended = false;
  private granting?: Promise<boolean>;

  constructor(
    private readonly delayMs: number,
    private readonly grant: () => Promise<boolean>,
    private readonly cancelled: () => void,
  ) {}

  outputTokenBudget(
    modelId: string,
    effort?: Parameters<NonNullable<AIProvider["outputTokenBudget"]>>[1],
  ) {
    return modelId === flashLite
      ? 2000
      : effort === "high" || effort === "max"
        ? 8192
        : 4096;
  }

  get confirmedStopped(): boolean {
    // Only valid for this sealed local fixture, whose timers cancel on abort.
    return this.ended || this.signal?.aborted === true;
  }

  async settleGrant(): Promise<void> {
    await this.granting?.catch(() => undefined);
  }

  async *stream({ signal }: Parameters<AIProvider["stream"]>[0]) {
    if (signal.aborted) return;
    this.granting = this.grant();
    if (!(await this.granting)) {
      this.cancelled();
      return;
    }
    if (signal.aborted) return;
    this.signal = signal;
    try {
      yield {
        type: "text_delta",
        text: "Synthetic request-scoped answer.",
      } as const;
      yield {
        type: "usage",
        inputTokens: 2,
        outputTokens: 5,
        totalTokens: 7,
      } as const;
      await setTimeout(this.delayMs, undefined, { signal });
      yield { type: "text_delta", text: " Completed." } as const;
    } finally {
      this.ended = true;
    }
  }
}
