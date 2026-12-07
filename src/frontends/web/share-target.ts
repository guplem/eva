/**
 * The names that the service worker and the page share for the Android share menu (#1300). The worker
 * keeps a shared text and its files in a cache, and the page takes them out.
 */

/** The address that the manifest's `share_target` posts to. */
export const shareAction = "/share";

/** The cache that holds one share until the page takes it. */
export const shareCache = "eva-share";

/** The entry with the shared title, text and link, and the number of files. */
export const sharedIndexUrl = "/shared/index";

/** The start of the entry of each shared file. */
export const sharedFilePrefix = "/shared/file/";

/** The entry of one shared file. Its `content-type` header is the file's type. */
export function sharedFileUrl(index: number): string {
  return `${sharedFilePrefix}${String(index)}`;
}

/** The header with the file's name, encoded as a URI component: a header holds ASCII only. */
export const sharedNameHeader = "x-eva-name";

/** The query that tells the page to take a share. */
export const sharedQuery = "shared";
