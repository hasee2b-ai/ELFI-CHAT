"use client";
import { ComposerMenu } from "./composer-menu";
import { reasoningOptions } from "../reasoning";
import type { ReasoningEffort } from "../reasoning";

export function ReasoningSelector(props: {
  values: readonly ReasoningEffort[];
  value: ReasoningEffort;
  onChange: (value: ReasoningEffort) => void;
}) {
  return (
    <ComposerMenu
      {...props}
      options={reasoningOptions}
      label="Reasoning effort"
    />
  );
}
