/**
 * The image that shows whole over the page (#1302). A chat bubble gets a new element when its turn
 * is stored, so the open image lives here, not in the bubble: the swap must not close it.
 */
import { useSyncExternalStore } from "react";

export interface ShownImage {
  /** The path from the vault root. */
  readonly path: string;
  readonly name: string;
}

let shown: ShownImage | null = null;
const listeners = new Set<() => void>();

function set(next: ShownImage | null): void {
  shown = next;
  for (const listener of listeners) listener();
}

export function showImage(image: ShownImage): void {
  set(image);
}

export function closeImage(): void {
  set(null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The image that shows whole, or null. */
export function useShownImage(): ShownImage | null {
  return useSyncExternalStore(subscribe, () => shown);
}
