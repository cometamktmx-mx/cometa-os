/** Small original clips only. The limit leaves room for multipart framing under
 * Vercel's request-body ceiling. No transcoding or poster generation is implied. */
export const MAX_STOREFRONT_VIDEO_BYTES = 3_500_000;
export const MAX_STOREFRONT_VIDEO_REQUEST_BYTES = 4_000_000;

export type StorefrontVideoKind = { mime: "video/mp4" | "video/webm"; extension: "mp4" | "webm" };

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const generatedPath = new RegExp(`^[a-zA-Z0-9_-]+/web/${uuid}/${uuid}\\.(mp4|webm)$`);

export function isOwnedStorefrontVideo(path: string, brandSlug: string): boolean {
  return path.startsWith(`${brandSlug}/web/`) && generatedPath.test(path);
}

/** Container-signature check, not a codec, playback, quality or malware scan. */
export function detectStorefrontVideo(bytes: Uint8Array): StorefrontVideoKind | null {
  if (bytes.length < 16 || bytes.length > MAX_STOREFRONT_VIDEO_BYTES) return null;
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  const size = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
  if (ascii(4, 8) === "ftyp" && size >= 16 && size <= bytes.length && /^[\x20-\x7e]{4}$/.test(ascii(8, 12))) {
    return { mime: "video/mp4", extension: "mp4" };
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3 && ascii(4, Math.min(bytes.length, 256)).includes("webm")) {
    return { mime: "video/webm", extension: "webm" };
  }
  return null;
}
