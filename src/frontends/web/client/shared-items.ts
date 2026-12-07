/**
 * A share from the Android share menu (#1300). The service worker keeps the shared text and files in a cache, and
 * opens the page. The page takes them out here, and puts them in the box of a new chat. Eva sends nothing.
 */
import { sharedFileUrl, sharedIndexUrl, sharedNameHeader, shareCache } from "../share-target.ts";

/** The text parts of a share. A browser often gives a link's address as its text. */
export interface SharedParts {
  readonly title?: string;
  readonly text?: string;
  readonly url?: string;
}

/** The text for the message box: each part on its own line, without a part that another part already holds. */
export function sharedText(parts: SharedParts): string {
  const all = [parts.title, parts.text, parts.url].map((part) => (part ?? "").trim()).filter((part) => part !== "");
  // A twin keeps its first copy.
  const kept = all.filter((part, index) =>
    all.every((other, at) => at === index || (other === part ? at > index : !other.includes(part))),
  );
  return kept.join("\n");
}

/** The part of the browser's `CacheStorage` that a share needs. */
export interface ShareCaches {
  open(name: string): Promise<Pick<Cache, "match">>;
  delete(name: string): Promise<boolean>;
}

export interface SharedItems {
  readonly text: string;
  readonly files: File[];
}

/** The share that waits in the worker's cache, or null. The cache is empty after. A bad entry gives null. */
export async function takeSharedItems(caches: ShareCaches): Promise<SharedItems | null> {
  try {
    const cache = await caches.open(shareCache);
    const index = await cache.match(sharedIndexUrl);
    if (index === undefined) return null;
    const kept = (await index.json()) as SharedParts & { readonly files?: number };
    const files: File[] = [];
    for (let at = 0; at < (kept.files ?? 0); at += 1) {
      const entry = await cache.match(sharedFileUrl(at));
      if (entry === undefined) continue;
      const name = decodeURIComponent(entry.headers.get(sharedNameHeader) ?? `shared-${String(at + 1)}`);
      files.push(new File([await entry.blob()], name, { type: entry.headers.get("content-type") ?? "" }));
    }
    await caches.delete(shareCache);
    return { text: sharedText(kept), files };
  } catch {
    return null;
  }
}
