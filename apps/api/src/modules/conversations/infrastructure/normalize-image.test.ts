import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { normalizeImage } from "./normalize-image.js";

describe("private image normalization", () => {
  it("validates JPEG bytes, removes EXIF and bounds the output dimensions", async () => {
    const input = await sharp({
      create: { width: 2400, height: 12, channels: 3, background: "#c07550" },
    })
      .withMetadata({ orientation: 1 })
      .jpeg()
      .toBuffer();
    const image = await normalizeImage(input, "../<private>.exe");
    expect(image.mediaType).toBe("image/jpeg");
    expect(image.width).toBe(2048);
    expect(image.filename).not.toMatch(/[./<>].*\./);
    expect((await sharp(image.bytes).metadata()).exif).toBeUndefined();
  });

  it("rejects arbitrary bytes, invalid PNG signatures and oversized payloads", async () => {
    for (const input of [
      Buffer.from("<svg></svg>"),
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      Buffer.alloc(5 * 1024 * 1024 + 1),
    ])
      await expect(normalizeImage(input, "spoof.png")).rejects.toThrow();
  });
});
