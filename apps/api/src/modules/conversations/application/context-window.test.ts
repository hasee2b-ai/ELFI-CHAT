import { describe, expect, it } from "vitest";
import { assistantBehavior } from "../../generation/application/assistant-behavior.js";
import { parseGenerationLimits } from "../../generation/application/validation.js";
import { recentContext } from "./context-window.js";
import { imageLimits } from "./image-policy.js";

const prompt = { role: "user", content: "follow-up" } as const;
const complete = {
  question: "previous question",
  answer: "previous answer",
  imageSizes: [],
};
const textOnly = { supportsImages: false };

describe("recent conversation context budget", () => {
  it("fits fifteen whole pairs, including the system and current prompt in the limit", () => {
    const select = recentContext(prompt, parseGenerationLimits(), textOnly);
    expect(select(Array.from({ length: 15 }, () => complete)).first).toBe(0);
    expect(select(Array.from({ length: 16 }, () => complete)).first).toBe(1);
  });

  it("includes UTF-8 system and prompt bytes and reserves the completion budget", () => {
    const turn = { ...complete, answer: "界".repeat(100) };
    const bytes = Buffer.byteLength(
      assistantBehavior.content + prompt.content + turn.question + turn.answer,
    );
    const limits = parseGenerationLimits({ maxInputBytes: bytes });
    expect(recentContext(prompt, limits, textOnly)([turn]).first).toBe(0);
    expect(
      recentContext(
        prompt,
        { ...limits, maxInputBytes: bytes - 1 },
        textOnly,
      )([turn]).first,
    ).toBe(1);
    const known = { ...textOnly, contextWindowTokens: 1800 };
    expect(
      recentContext(prompt, limits, { ...known, completionTokens: 100 })([turn])
        .first,
    ).toBe(0);
    expect(
      recentContext(prompt, limits, { ...known, completionTokens: 600 })([turn])
        .first,
    ).toBe(1);
  });

  it("rejects an oversized latest message and stops at an oversized prior pair", () => {
    const limits = parseGenerationLimits();
    const oversized = "a".repeat(limits.maxMessageChars + 1);
    expect(() =>
      recentContext({ ...prompt, content: oversized }, limits, textOnly),
    ).toThrow(expect.objectContaining({ code: "CONTEXT_LIMIT_EXCEEDED" }));
    expect(
      recentContext(
        prompt,
        limits,
        textOnly,
      )([complete, { ...complete, answer: oversized }, complete]).first,
    ).toBe(2);
  });

  it("counts eligible image bytes for multimodal context and preserves text for a text-only model", () => {
    const limits = parseGenerationLimits();
    const older = {
      ...complete,
      imageSizes: [imageLimits.fileBytes, imageLimits.fileBytes],
    };
    const latest = { ...complete, imageSizes: [1] };
    expect(
      recentContext(prompt, limits, { supportsImages: true })([older, latest]),
    ).toEqual({ first: 1, includeImages: true });
    expect(recentContext(prompt, limits, textOnly)([older, latest])).toEqual({
      first: 0,
      includeImages: false,
      imageNotices: new Set([1, 0]),
    });
  });

  it("keeps text at the budget boundary and spends only spare budget on historical image notices", () => {
    const imageTurn = { ...complete, imageSizes: [123] };
    const bytes = Buffer.byteLength(
      assistantBehavior.content +
        prompt.content +
        imageTurn.question +
        imageTurn.answer,
    );
    const limits = parseGenerationLimits({ maxInputBytes: bytes });
    expect(recentContext(prompt, limits, textOnly)([imageTurn])).toEqual({
      first: 0,
      includeImages: false,
      imageNotices: new Set(),
    });
    expect(() =>
      recentContext(
        {
          ...prompt,
          images: [{ mediaType: "image/png", bytes: Uint8Array.of(1) }],
        },
        limits,
        textOnly,
      ),
    ).toThrow(expect.objectContaining({ code: "IMAGE_INPUT_UNAVAILABLE" }));
  });

  it("omits image guidance when the image is outside the window or the attachment reference is missing", () => {
    const select = recentContext(prompt, parseGenerationLimits(), textOnly);
    const outsideWindow = [
      { ...complete, imageSizes: [123] },
      ...Array.from({ length: 15 }, () => complete),
    ];
    expect(select(outsideWindow)).toEqual({
      first: 1,
      includeImages: false,
      imageNotices: new Set(),
    });
    expect(select([complete])).toEqual({
      first: 0,
      includeImages: false,
      imageNotices: new Set(),
    });
  });
});
