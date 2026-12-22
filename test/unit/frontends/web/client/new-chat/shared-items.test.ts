import { describe, expect, test } from "bun:test";
import {
  dropShare,
  sharedText,
  shareWaits,
  takeShare,
  takeSharedItems,
  type ShareCaches,
} from "../../../../../../src/frontends/web/client/new-chat/shared-items.ts";
import {
  shareCache,
  sharedFileUrl,
  sharedIndexUrl,
  sharedNameHeader,
} from "../../../../../../src/frontends/web/share-target.ts";

describe("sharedText (#1300)", () => {
  test("a link from a browser gives its title and its address", () => {
    expect(sharedText({ title: "Example page", text: "", url: "https://example.com/a" })).toBe(
      "Example page\nhttps://example.com/a",
    );
  });

  test("a link that the text already holds shows once, and so does a part that shows twice", () => {
    expect(sharedText({ title: "Example", text: "Look: https://example.com/a", url: "https://example.com/a" })).toBe(
      "Example\nLook: https://example.com/a",
    );
    expect(sharedText({ title: "Note", text: "Note", url: "" })).toBe("Note");
  });

  test("a title that is part of the text or of the link stays", () => {
    expect(sharedText({ title: "news", text: "", url: "https://example.com/breaking-news" })).toBe(
      "news\nhttps://example.com/breaking-news",
    );
    expect(sharedText({ title: "Eva", text: "Eva is great", url: "" })).toBe("Eva\nEva is great");
  });

  test("a share with no text gives an empty text", () => {
    expect(sharedText({ title: " ", text: "", url: "" })).toBe("");
  });
});

/** A fake of the browser's caches, with only the share's cache in it. */
function fakeCaches(entries: Map<string, Response>): ShareCaches & { readonly deleted: string[] } {
  const deleted: string[] = [];
  return {
    deleted,
    delete: (name) => {
      deleted.push(name);
      return Promise.resolve(true);
    },
    has: (name) => Promise.resolve(name === shareCache && entries.size > 0),
    open: (name) =>
      Promise.resolve({
        match: (url: string) => Promise.resolve(name === shareCache ? entries.get(url)?.clone() : undefined),
      }),
  };
}

const index = (files: number, text = ""): Response => new Response(JSON.stringify({ title: "", text, url: "", files }));

describe("takeSharedItems (#1300)", () => {
  test("gives the text and the files that the worker kept, then empties its cache", async () => {
    const entries = new Map<string, Response>([
      [sharedIndexUrl, index(2, "What is this?")],
      [
        sharedFileUrl(0),
        new Response("one", {
          headers: { "content-type": "image/jpeg", [sharedNameHeader]: encodeURIComponent("a b.jpg") },
        }),
      ],
      [
        sharedFileUrl(1),
        new Response("two", { headers: { "content-type": "application/pdf", [sharedNameHeader]: "notes.pdf" } }),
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
    expect(caches.deleted).toEqual([shareCache]);
  });

  test("a file with no name, or with a name that does not decode, gets a number", async () => {
    const entries = new Map<string, Response>([
      [sharedIndexUrl, index(2)],
      [sharedFileUrl(0), new Response("one", { headers: { [sharedNameHeader]: "" } })],
      [sharedFileUrl(1), new Response("two", { headers: { [sharedNameHeader]: "%E0%A4%A" } })],
    ]);
    const items = await takeSharedItems(fakeCaches(entries));
    expect(items?.files.map((file) => file.name)).toEqual(["shared-1", "shared-2"]);
  });

  test("gives nothing when no share waits, and a bad share goes from the cache", async () => {
    expect(await takeSharedItems(fakeCaches(new Map()))).toBeNull();
    const caches = fakeCaches(new Map([[sharedIndexUrl, new Response("{bad")]]));
    expect(await takeSharedItems(caches)).toBeNull();
    expect(caches.deleted).toEqual([shareCache]);
  });

  test("a file that the cache lost is left out", async () => {
    const entries = new Map([[sharedIndexUrl, index(1, "Hi")]]);
    const items = await takeSharedItems(fakeCaches(entries));
    expect(items).toEqual({ text: "Hi", files: [] });
  });
});

describe("takeShare (#1300)", () => {
  const waiting = (): Map<string, Response> =>
    new Map<string, Response>([
      [sharedIndexUrl, index(1, "Look at this")],
      [sharedFileUrl(0), new Response("one", { headers: { [sharedNameHeader]: "a.jpg" } })],
    ]);

  test("reads the unsent texts first, then gives the files and the text of the share", async () => {
    const steps: string[] = [];
    await takeShare({
      caches: fakeCaches(waiting()),
      sync: () => {
        steps.push("sync");
        return Promise.resolve();
      },
      fillText: (text) => steps.push(`text: ${text}`),
      offerFiles: (files) => steps.push(`files: ${files.map((file) => file.name).join(", ")}`),
    });
    expect(steps).toEqual(["sync", "files: a.jpg", "text: Look at this"]);
  });

  test("a failed sync still takes the share, and two takes at once take it once", async () => {
    const texts: string[] = [];
    const taker = {
      caches: fakeCaches(waiting()),
      sync: () => Promise.reject(new Error("offline")),
      fillText: (text: string) => texts.push(text),
      offerFiles: () => undefined,
    };
    await Promise.all([takeShare(taker), takeShare(taker)]);
    expect(texts).toEqual(["Look at this"]);
  });

  test("a share of only files fills no text, and no share needs no read of the unsent texts", async () => {
    const steps: string[] = [];
    const taker = {
      sync: () => {
        steps.push("sync");
        return Promise.resolve();
      },
      fillText: (text: string) => steps.push(`text: ${text}`),
      offerFiles: () => undefined,
    };
    await takeShare({ ...taker, caches: fakeCaches(new Map()) });
    expect(steps).toEqual([]);
    await takeShare({ ...taker, caches: fakeCaches(new Map([[sharedIndexUrl, index(0)]])) });
    expect(steps).toEqual(["sync"]);
  });
});

describe("shareWaits and dropShare (#1391)", () => {
  test("a waiting share stays in the cache while the person picks where it goes", async () => {
    const caches = fakeCaches(new Map([[sharedIndexUrl, index(0, "Hi")]]));
    expect(await shareWaits(caches)).toBe(true);
    expect(caches.deleted).toEqual([]);
    expect(await shareWaits(fakeCaches(new Map()))).toBe(false);
  });

  test("a cache that fails says that no share waits", async () => {
    const broken = { ...fakeCaches(new Map()), has: () => Promise.reject(new Error("no storage")) };
    expect(await shareWaits(broken)).toBe(false);
  });

  test("a cancel drops the share, and a cache that fails to drop it does not throw", async () => {
    const caches = fakeCaches(new Map([[sharedIndexUrl, index(0, "Hi")]]));
    await dropShare(caches);
    expect(caches.deleted).toEqual([shareCache]);
    await dropShare({ ...caches, delete: () => Promise.reject(new Error("no storage")) });
  });
});
