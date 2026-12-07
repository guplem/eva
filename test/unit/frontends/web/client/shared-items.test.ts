import { describe, expect, test } from "bun:test";
import { sharedText, takeSharedItems, type ShareCaches } from "../../../../../src/frontends/web/client/shared-items.ts";
import { sharedFileUrl, sharedIndexUrl } from "../../../../../src/frontends/web/share-target.ts";

describe("sharedText (#1300)", () => {
  test("a link from a browser gives its title and its address", () => {
    expect(sharedText({ title: "Example page", text: "", url: "https://example.com/a" })).toBe(
      "Example page\nhttps://example.com/a",
    );
  });

  test("a part that another part already holds shows once", () => {
    expect(sharedText({ title: "Example", text: "Look: https://example.com/a", url: "https://example.com/a" })).toBe(
      "Example\nLook: https://example.com/a",
    );
    expect(sharedText({ title: "Note", text: "Note", url: "" })).toBe("Note");
  });

  test("a share with no text gives an empty text", () => {
    expect(sharedText({ title: " ", text: "", url: "" })).toBe("");
  });
});

/** A fake of the browser's caches, with one cache in it. */
function fakeCaches(entries: Map<string, Response>): ShareCaches & { readonly deleted: string[] } {
  const deleted: string[] = [];
  return {
    deleted,
    delete: (name) => {
      deleted.push(name);
      return Promise.resolve(true);
    },
    open: () =>
      Promise.resolve({
        match: (url: string) => Promise.resolve(entries.get(url)),
      }),
  };
}

describe("takeSharedItems (#1300)", () => {
  test("gives the text and the files that the worker kept, then empties its cache", async () => {
    const entries = new Map<string, Response>([
      [sharedIndexUrl, new Response(JSON.stringify({ title: "", text: "What is this?", url: "", files: 2 }))],
      [
        sharedFileUrl(0),
        new Response("one", { headers: { "content-type": "image/jpeg", "x-eva-name": encodeURIComponent("a b.jpg") } }),
      ],
      [
        sharedFileUrl(1),
        new Response("two", { headers: { "content-type": "application/pdf", "x-eva-name": "notes.pdf" } }),
      ],
    ]);
    const caches = fakeCaches(entries);
    const items = await takeSharedItems(caches);
    expect(items?.text).toBe("What is this?");
    expect(items?.files.map((file) => [file.name, file.type])).toEqual([
      ["a b.jpg", "image/jpeg"],
      ["notes.pdf", "application/pdf"],
    ]);
    expect(await items?.files[0]?.text()).toBe("one");
    expect(caches.deleted).toHaveLength(1);
  });

  test("gives nothing when no share waits, or when the kept share is bad", async () => {
    expect(await takeSharedItems(fakeCaches(new Map()))).toBeNull();
    expect(await takeSharedItems(fakeCaches(new Map([[sharedIndexUrl, new Response("{bad")]])))).toBeNull();
  });

  test("a file that the cache lost is left out", async () => {
    const entries = new Map([[sharedIndexUrl, new Response(JSON.stringify({ text: "Hi", files: 1 }))]]);
    const items = await takeSharedItems(fakeCaches(entries));
    expect(items).toEqual({ text: "Hi", files: [] });
  });
});
