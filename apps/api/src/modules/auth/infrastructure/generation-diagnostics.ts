import type { GenerationObserver } from "../../generation/application/contracts.js";

export const generationDiagnostics: GenerationObserver = {
  record(entry) {
    if (entry.status === "running" || entry.status === "cancelling") return;
    const output = JSON.stringify({ event: "generation_diagnostic", ...entry });
    if (
      entry.failureCode ||
      entry.cancellationSource ||
      entry.persistence === "failed"
    )
      console.warn(output);
    else console.info(output);
  },
};
