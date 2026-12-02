/**
 * The last page that the person saw in each entry of the main navigation (#1206). A tap on an
 * entry opens that page again, such as the chat that the person read before they opened Files.
 * The browser tab keeps the pages in `sessionStorage`: a reload keeps them, and a new tab starts
 * at the top of each entry, so a page that is gone, such as a deleted chat, stays rare.
 */
import { addressOf, destinationOf, type Destination } from "./navigation.ts";

/** The part of `sessionStorage` that this module uses, so a test gives its own. */
export interface PageStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const storeKey = "eva.lastPages";

/** The page of an entry belongs to it only under its own address, so a stale record opens the top. */
function belongsTo(destination: Destination, address: string): boolean {
  const top = addressOf(destination);
  return destinationOf(address) === destination && (address === top || address.startsWith(`${top}/`));
}

/** Blocked storage, or a bad record, gives no pages. A browser can throw on the first read of `sessionStorage`. */
function readPages(store?: PageStore): Record<string, unknown> {
  try {
    const stored: unknown = JSON.parse((store ?? sessionStorage).getItem(storeKey) ?? "{}");
    return typeof stored === "object" && stored !== null && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Keeps the address as the last page of its entry. An address that names no entry, such as a chat link, is not kept. */
export function rememberPage(address: string, store?: PageStore): void {
  const destination = destinationOf(address);
  if (destination === null || !belongsTo(destination, address)) return;
  try {
    const used = store ?? sessionStorage;
    used.setItem(storeKey, JSON.stringify({ ...readPages(used), [destination]: address }));
  } catch {
    // Blocked storage: each entry opens its top page, as before.
  }
}

/** The address that a tap on the entry opens: its last page, or its top page. */
export function lastAddressOf(destination: Destination, store?: PageStore): string {
  const kept = readPages(store)[destination];
  return typeof kept === "string" && belongsTo(destination, kept) ? kept : addressOf(destination);
}
