import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { thumbnailOf } from "../../../../src/core/files/file-thumbnail.ts";

const icon = new Uint8Array(readFileSync(join(import.meta.dir, "../../../../src/frontends/web/icons/icon-512.png")));

async function bigPhoto(): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Bun.Image(icon).resize(2400, 1600).jpeg({ quality: 95 }).bytes());
}

describe("thumbnailOf", () => {
  test("a large photo becomes a small WebP copy that fits inside 720 pixels (#1345)", async () => {
    const photo = await bigPhoto();
    const thumbnail = await thumbnailOf({ name: "photo.JPG", bytes: photo, zip: false });
    expect(thumbnail.name).toBe("photo.webp");
    expect(thumbnail.bytes.length).toBeLessThan(photo.length / 4);
    const size = await new Bun.Image(thumbnail.bytes).metadata();
    expect(size).toEqual({ width: 720, height: 480, format: "webp" });
  });

  test("a small image keeps its size", async () => {
    const thumbnail = await thumbnailOf({ name: "icon.png", bytes: icon, zip: false });
    expect(await new Bun.Image(thumbnail.bytes).metadata()).toEqual({ width: 512, height: 512, format: "webp" });
  });

  test("a GIF comes whole, so its animation still plays", async () => {
    const gif = { name: "dance.gif", bytes: new Uint8Array([0x47, 0x49, 0x46]), zip: false };
    expect(await thumbnailOf(gif)).toBe(gif);
  });

  test("an animated PNG and an animated WebP come whole, so they still move", async () => {
    // An acTL chunk right after the IHDR chunk, which ends at byte 33, marks an animated PNG.
    const actl = new Uint8Array([0, 0, 0, 8, ...new TextEncoder().encode("acTL"), 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0]);
    const apng = {
      name: "dance.png",
      bytes: new Uint8Array([...icon.subarray(0, 33), ...actl, ...icon.subarray(33)]),
      zip: false,
    };
    expect(await thumbnailOf(apng)).toBe(apng);
    const header = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8X\0\0\0\0");
    const webp = { name: "dance.webp", bytes: new Uint8Array([...header, 0x02, 0, 0, 0]), zip: false };
    expect(await thumbnailOf(webp)).toBe(webp);
  });

  test("a PNG with chunks before its image data still becomes a copy", async () => {
    const text = new Uint8Array([0, 0, 0, 1, ...new TextEncoder().encode("tEXt"), 0x41, 0, 0, 0, 0]);
    const png = new Uint8Array([...icon.subarray(0, 33), ...text, ...icon.subarray(33)]);
    const thumbnail = await thumbnailOf({ name: "note.png", bytes: png, zip: false });
    expect(thumbnail.name).toBe("note.webp");
  });

  test("an image that does not decode comes whole, as the download route sends it", async () => {
    const broken = { name: "photo.jpg", bytes: new Uint8Array([1, 2, 3]), zip: false };
    expect(await thumbnailOf(broken)).toBe(broken);
  });
});
