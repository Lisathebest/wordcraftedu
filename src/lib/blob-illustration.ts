import { put } from "@vercel/blob";
import { randomUUID } from "node:crypto";

// Keep a JSON-encoded migration request below Vercel's request body limit.
export const MAX_ILLUSTRATION_BYTES = 3 * 1024 * 1024;

/** Decode only image data URIs; never fetch a user-provided URL on the server. */
export function decodeIllustrationData(value: unknown) {
  if (typeof value !== "string") throw new Error("Image data is required.");
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]*={0,2})$/i.exec(value);
  if (!match || !match[2] || match[2].length % 4 !== 0) throw new Error("Invalid image data.");
  if (match[2].length > Math.ceil(MAX_ILLUSTRATION_BYTES / 3) * 4 || Buffer.byteLength(match[2], "base64") > MAX_ILLUSTRATION_BYTES) {
    throw new Error("Image is too large to save.");
  }
  const contentType = match[1].toLowerCase();
  const extension = contentType === "image/jpeg" ? "jpg" : contentType.slice("image/".length);
  const bytes = Buffer.from(match[2], "base64");
  const valid = contentType === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : contentType === "image/jpeg" ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
    : contentType === "image/gif" ? ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString("ascii"))
    : bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  if (!valid) throw new Error("Invalid image data.");
  return { contentType, extension, bytes };
}

/** The URL is intentionally public so students can display shared vocabulary. */
export async function storeIllustration(value: string) {
  const image = decodeIllustrationData(value);
  const result = await put(`wordcraft/illustrations/${randomUUID()}.${image.extension}`, image.bytes, {
    access: "public",
    contentType: image.contentType,
    addRandomSuffix: false,
    abortSignal: AbortSignal.timeout(10000),
  });
  return result.url;
}
