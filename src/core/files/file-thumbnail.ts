/**
 * A small copy of a vault image for the preview in a chat bubble (#1345). A phone photo can be
 * several megabytes, and the bubble shows it 120 pixels high. The whole image loads only when the
 * person taps the preview.
 */
import type { VaultDownload } from "./file-download.ts";

/** A bubble shows an image at most 240 by 120 CSS pixels: 720 pixels stays sharp on a 3x phone screen. */
const thumbnailSide = 720;
/** About 50 megapixels, a large camera photo. A larger image would hold too much memory while it decodes. */
const maxPixels = 50_000_000;
/** Bun decodes only the first frame of a GIF, so a GIF stays whole and keeps its animation. */
const resizable = new Set(["png", "jpg", "jpeg", "webp", "bmp"]);

/**
 * A WebP copy of `image` that fits inside 720 by 720 pixels. Bun turns a phone photo upright from
 * its EXIF data. A GIF, and an image that does not decode, come back whole, as the download route
 * sends them, so the preview still shows.
 */
export async function thumbnailOf(image: VaultDownload): Promise<VaultDownload> {
  const match = /^(.*)\.([^.]+)$/.exec(image.name);
  if (image.zip || match === null || !resizable.has(match[2]?.toLowerCase() ?? "") || isAnimated(image.bytes))
    return image;
  try {
    const bytes = await new Bun.Image(image.bytes, { maxPixels })
      .resize(thumbnailSide, thumbnailSide, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 75 })
      .bytes();
    return { name: `${match[1] ?? ""}.webp`, bytes: new Uint8Array(bytes), zip: false };
  } catch {
    return image;
  }
}

const ascii = (bytes: Uint8Array, start: number, end: number): string =>
  String.fromCharCode(...bytes.subarray(start, end));

/**
 * True for an animated WebP or PNG. Bun would keep only the first frame. An animated WebP sets
 * the animation flag of its VP8X chunk. An animated PNG has an `acTL` chunk before its image data.
 */
function isAnimated(bytes: Uint8Array): boolean {
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 16) === "WEBPVP8X") return ((bytes[20] ?? 0) & 0x02) !== 0;
  if (ascii(bytes, 1, 4) !== "PNG") return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // An unsigned length only moves forward, so a damaged file cannot loop.
  for (let at = 8; at + 8 <= bytes.length; at += view.getUint32(at) + 12) {
    const type = ascii(bytes, at + 4, at + 8);
    if (type === "acTL") return true;
    if (type === "IDAT") return false;
  }
  return false;
}
