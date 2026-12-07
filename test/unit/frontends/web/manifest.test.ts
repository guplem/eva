import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shareAction } from "../../../../src/frontends/web/share-target.ts";

const manifest = JSON.parse(
  readFileSync(join(import.meta.dir, "../../../../src/frontends/web/manifest.webmanifest"), "utf8"),
) as {
  readonly id?: unknown;
  readonly start_url?: unknown;
  readonly share_target?: unknown;
  readonly shortcuts?: unknown;
};

describe("the web app manifest", () => {
  test("puts Eva in the Android share menu for text, links and every kind of file (#1300)", () => {
    expect(manifest.share_target).toEqual({
      action: shareAction,
      method: "POST",
      enctype: "multipart/form-data",
      params: { title: "title", text: "text", url: "url", files: [{ name: "files", accept: ["*/*"] }] },
    });
  });

  test("keeps the identity that Chrome gave the app before the manifest had an id (#1304)", () => {
    expect(manifest.id).toBe("/");
    expect(manifest.start_url).toBe("/");
  });

  test("offers shortcuts to New chat, Files, Projects and Cases on a long press of the icon (#1304)", () => {
    const icon = (name: string): unknown => [
      { src: `/shortcut-${name}.png`, sizes: "96x96", type: "image/png", purpose: "any maskable" },
    ];
    expect(manifest.shortcuts).toEqual([
      { name: "New chat", url: "/#/chats/new", icons: icon("chat") },
      { name: "Files", url: "/#/files", icons: icon("files") },
      { name: "Projects", url: "/#/projects", icons: icon("projects") },
      { name: "Cases", url: "/#/cases", icons: icon("cases") },
    ]);
  });
});
