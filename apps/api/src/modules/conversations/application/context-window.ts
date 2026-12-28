import { assistantBehavior } from "../../generation/application/assistant-behavior.js";
import { GenerationError } from "../../generation/application/generation-error.js";
import type { GenerationMessage } from "../../generation/application/contracts.js";
import type { GenerationLimits } from "../../generation/application/validation.js";
import type { ContextSelection } from "./contracts.js";
import { imageLimits } from "./image-policy.js";

interface ModelContextBudget {
  supportsImages: boolean;
  contextWindowTokens?: number;
  completionTokens?: number;
}

export const historicalImageNotice =
  "\n\n[An image from this turn is unavailable to the selected model. Use prior descriptions when sufficient. Acknowledge unknown visual details without guessing. If inspection is needed, suggest switching to Flash Lite in this chat only if the original is still in its eligible context. Do not suggest uploading to the selected model.]";

export function recentContext(
  prompt: GenerationMessage,
  limits: GenerationLimits,
  model: ModelContextBudget,
): ContextSelection {
  // UTF-8 bytes plus framing are an estimate, not the provider tokenizer.
  const framingTokens = 16;
  const estimatedInputLimit =
    model.contextWindowTokens !== undefined &&
    model.completionTokens !== undefined
      ? Math.floor(model.contextWindowTokens * 0.9) - model.completionTokens
      : Infinity;
  const promptImages = prompt.images ?? [];
  if (promptImages.length && !model.supportsImages)
    throw new GenerationError("IMAGE_INPUT_UNAVAILABLE");
  const initialBytes =
    Buffer.byteLength(assistantBehavior.content, "utf8") +
    Buffer.byteLength(prompt.content, "utf8");
  const initialImageBytes = promptImages.reduce(
    (sum, image) => sum + image.bytes.byteLength,
    0,
  );
  const fits = (
    bytes: number,
    messages: number,
    images: number,
    imageBytes: number,
  ) =>
    bytes <= limits.maxInputBytes &&
    bytes + messages * framingTokens <= estimatedInputLimit &&
    messages <= limits.maxMessages &&
    images <= imageLimits.perContext &&
    imageBytes <= imageLimits.contextBytes;
  if (
    !prompt.content.trim() ||
    prompt.content.length > limits.maxMessageChars ||
    !fits(initialBytes, 2, promptImages.length, initialImageBytes)
  )
    throw new GenerationError("CONTEXT_LIMIT_EXCEEDED");

  return (turns) => {
    let bytes = initialBytes;
    let images = promptImages.length;
    let imageBytes = initialImageBytes;
    let first = turns.length;
    for (let index = turns.length - 1; index >= 0; index--) {
      const turn = turns[index];
      if (
        !turn ||
        !turn.question.trim() ||
        !turn.answer.trim() ||
        turn.question.length > limits.maxMessageChars ||
        turn.answer.length > limits.maxMessageChars ||
        (model.supportsImages &&
          turn.imageSizes.length > imageLimits.perMessage)
      )
        break;
      const nextBytes =
        bytes +
        Buffer.byteLength(turn.question, "utf8") +
        Buffer.byteLength(turn.answer, "utf8");
      const nextImages =
        images + (model.supportsImages ? turn.imageSizes.length : 0);
      const nextImageBytes =
        imageBytes +
        (model.supportsImages
          ? turn.imageSizes.reduce((sum, size) => sum + size, 0)
          : 0);
      if (
        !fits(
          nextBytes,
          2 + (turns.length - index) * 2,
          nextImages,
          nextImageBytes,
        )
      )
        break;
      bytes = nextBytes;
      images = nextImages;
      imageBytes = nextImageBytes;
      first = index;
    }
    if (model.supportsImages) return { first, includeImages: true };

    // Keep eligible conversation text before spending spare budget on notices.
    const imageNotices = new Set<number>();
    const messages = 2 + (turns.length - first) * 2;
    const noticeBytes = Buffer.byteLength(historicalImageNotice, "utf8");
    for (let index = turns.length - 1; index >= first; index--) {
      const turn = turns[index];
      if (
        turn?.imageSizes.length &&
        turn.question.length + historicalImageNotice.length <=
          limits.maxMessageChars &&
        fits(bytes + noticeBytes, messages, 0, 0)
      ) {
        imageNotices.add(index);
        bytes += noticeBytes;
      }
    }
    return { first, includeImages: false, imageNotices };
  };
}
