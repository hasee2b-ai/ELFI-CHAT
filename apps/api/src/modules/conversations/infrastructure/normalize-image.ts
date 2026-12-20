import sharp from "sharp";
import { imageLimits } from "../application/image-policy.js";
import type { ImageMediaType } from "../application/image-policy.js";

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export async function normalizeImage(input: Buffer, originalName: string) {
  if (input.length === 0 || input.length > imageLimits.fileBytes)
    throw new Error("Invalid image size");
  const png = input.subarray(0, 8).equals(pngSignature);
  const jpeg = input[0] === 255 && input[1] === 216 && input[2] === 255;
  if (!png && !jpeg) throw new Error("Unsupported image");
  // Reject APNG, including decoders which otherwise silently read just its first frame.
  if (png) {
    for (let offset = 8; offset + 12 <= input.length;) {
      const length = input.readUInt32BE(offset);
      if (length > input.length - offset - 12) throw new Error("Corrupt image");
      const type = input.toString("ascii", offset + 4, offset + 8);
      if (type === "acTL") throw new Error("Unsupported animated image");
      offset += length + 12;
      if (type === "IEND") break;
    }
  }
  const decoder = sharp(input, {
    limitInputPixels: imageLimits.inputPixels,
    failOn: "warning",
  });
  const metadata = await decoder.metadata();
  if (metadata.format !== (png ? "png" : "jpeg") || (metadata.pages ?? 1) !== 1)
    throw new Error("Unsupported image");
  const pipeline = decoder.rotate().resize({
    width: imageLimits.outputEdge,
    height: imageLimits.outputEdge,
    fit: "inside",
    withoutEnlargement: true,
  });
  const { data, info } = await (
    png ? pipeline.png() : pipeline.jpeg({ quality: 85 })
  ).toBuffer({ resolveWithObject: true });
  if (data.length > imageLimits.fileBytes)
    throw new Error("Invalid image size");
  const stem = Array.from(
    originalName
      .normalize("NFC")
      .replace(/\.[^.]*$/, "")
      .replace(/[^\p{L}\p{N}\p{M} _-]+/gu, "-")
      .trim(),
  )
    .slice(0, 80)
    .join("");
  const mediaType: ImageMediaType = png ? "image/png" : "image/jpeg";
  return {
    bytes: data,
    mediaType,
    filename: (stem || "image") + (png ? ".png" : ".jpg"),
    width: info.width,
    height: info.height,
    size: data.length,
  };
}
