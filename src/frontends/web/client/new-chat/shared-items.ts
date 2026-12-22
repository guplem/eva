/**
 * A share from the Android share menu (#1300). The service worker keeps the shared text and files in a cache, and
 * opens the page. The page takes them out here, and puts them in the box of a new chat or of a chat that exists
 * (#1391). Eva sends nothing.
 */
import { sharedFileUrl, sharedIndexUrl, sharedNameHeader, shareCache } from "../../share-target.ts";

/** The text parts of a share. A browser often gives a link's address as its text. */
export interface SharedParts {
  readonly title?: string;
  readonly text?: string;
  readonly url?: string;
}

/**
 * The text for the message box: each part on its own line. A part that shows twice shows once. A browser often puts
 * the link in the text too, so the link shows only once.
 */
export function sharedText(parts: SharedParts): string {
  const clean = (part: string | undefined): string => (part ?? "").trim();
  const [title, text, url] = [clean(parts.title), clean(parts.text), clean(parts.url)];
  const lines = [title, text, title.includes(url) || text.includes(url) ? "" : url];
  return lines.filter((line, index) => line !== "" && lines.indexOf(line) === index).join("\n");
}

/** The part of the browser's `CacheStorage` that a share needs. */
export interface ShareCaches {
  open(name: string): Promise<Pick<Cache, "match">>;
  delete(name: string): Promise<boolean>;
  has(name: string): Promise<boolean>;
}

export interface SharedItems {
  readonly text: string;
  readonly files: File[];
}

/** The name of a kept file. A file with no name, or with a bad one, gets a number. */
function fileName(header: string | null, at: number): string {
  try {
    if (header !== null && header !== "") return decodeURIComponent(header);
  } catch {
    // The number below.
  }
  return `shared-${String(at + 1)}`;
}

/** The share that waits in the worker's cache, or null. The cache is empty after, also when it held a bad share. */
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
      const type = entry.headers.get("content-type") ?? "";
      files.push(new File([await entry.blob()], fileName(entry.headers.get(sharedNameHeader), at), { type }));
    }
    return { text: sharedText(kept), files };
  } catch {
    return null;
  } finally {
    await caches.delete(shareCache).catch(() => false);
  }
}

/** What the page does with a share: the box that gets it. A test gives fakes. */
export interface ShareTaker {
  readonly caches: ShareCaches;
  /** Reads the unsent texts from Eva, so the shared text goes after the newest typed text, from any device. */
  readonly sync: () => Promise<void>;
  readonly fillText: (text: string) => void;
  readonly offerFiles: (files: readonly File[]) => void;
}

/** True while a take runs: two pages, or a render twice, must not take one share twice. */
let taking = false;

/**
 * Puts a waiting share in the box that the taker gives. The New chat page calls it once the person is logged in and
 * picked the box, so a share that waits for the login, or for the next open of New chat, is not lost.
 */
export async function takeShare(taker: ShareTaker): Promise<void> {
  if (taking) return;
  taking = true;
  try {
    // Most opens of New chat have no share, and need no read of the unsent texts.
    if (!(await taker.caches.has(shareCache))) return;
    // A failed read keeps the copy of the tab, as at each sync.
    await taker.sync().catch(() => undefined);
    const items = await takeSharedItems(taker.caches);
    if (items === null) return;
    taker.offerFiles(items.files);
    if (items.text !== "") taker.fillText(items.text);
  } finally {
    taking = false;
  }
}

/**
 * True when a share waits in the worker's cache (#1391). The share stays there while the person picks the chat that
 * gets it, so a reload shows the choice again. A cache that fails holds no share.
 */
export async function shareWaits(caches: Pick<ShareCaches, "has">): Promise<boolean> {
  return caches.has(shareCache).catch(() => false);
}

/** Drops the waiting share, as Back does in the share target of a native app (#1391). */
export async function dropShare(caches: Pick<ShareCaches, "delete">): Promise<void> {
  await caches.delete(shareCache).catch(() => false);
}
