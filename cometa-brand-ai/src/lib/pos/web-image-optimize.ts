import sharp from "sharp";

// Images are decoded once at upload, never on a shopper's request. Keep the
// original untouched; the optional derivative is lossless and bounded.
export async function optimizeWebImage(bytes: Uint8Array): Promise<Buffer | null> {
  const input = sharp(bytes, { limitInputPixels: 40_000_000, failOn: "error" });
  const metadata = await input.metadata();
  if (!metadata.width || !metadata.height || (metadata.pages ?? 1) !== 1) {
    throw new Error("Unsupported image");
  }
  const result = await input.rotate().resize({
    width: 1600,
    height: 1600,
    fit: "inside",
    withoutEnlargement: true,
  }).keepIccProfile().webp({ lossless: true }).toBuffer();
  return result.byteLength < bytes.byteLength ? result : null;
}
