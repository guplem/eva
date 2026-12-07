import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shareAction } from "../../../../src/frontends/web/share-target.ts";

const manifest = JSON.parse(
  readFileSync(join(import.meta.dir, "../../../../src/frontends/web/manifest.webmanifest"), "utf8"),
) as { readonly share_target?: unknown };

describe("the web app manifest", () => {
  test("puts Eva in the Android share menu for text, links and every kind of file (#1300)", () => {
    expect(manifest.share_target).toEqual({
      action: shareAction,
      method: "POST",
      enctype: "multipart/form-data",
      params: { title: "title", text: "text", url: "url", files: [{ name: "files", accept: ["*/*"] }] },
    });
  });
});
