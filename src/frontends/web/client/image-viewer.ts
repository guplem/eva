/**
 * The image that shows whole over the page (#1302). A chat bubble gets a new element when its turn
 * is stored, so the open image lives here, not in the bubble: the swap must not close it.
 * The viewer keeps the other images of the message too, so the person moves between them (#1356).
 */
import { useSyncExternalStore } from "react";

export interface ShownImage {
  /** The path from the vault root. */
  readonly path: string;
  readonly name: string;
}

/** The image that shows whole, and its place among the images of its message. */
export interface ShownImages {
  readonly image: ShownImage;
  readonly index: number;
  readonly count: number;
}

let list: readonly ShownImage[] = [];
let shown: ShownImages | null = null;
const listeners = new Set<() => void>();

function set(images: readonly ShownImage[], index: number | null): void {
  list = index === null ? [] : images;
  const image = index === null ? undefined : images[index];
  shown = index === null || image === undefined ? null : { image, index, count: images.length };
  for (const listener of listeners) listener();
}

/** Shows the image at `index` of the images of one message. */
export function showImage(images: readonly ShownImage[], index: number): void {
  set(images, index);
}

/** Shows the next image (1) or the previous image (-1). The list does not wrap. */
export function stepImage(step: 1 | -1): void {
  if (shown === null) return;
  const index = shown.index + step;
  if (index < 0 || index >= list.length) return;
  set(list, index);
}

/** The parts of a key press that decide a step. */
export interface StepKey {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly defaultPrevented: boolean;
}

/**
 * The step of an arrow key, or null. An arrow in a text field moves the caret, and an arrow under
 * another dialog, such as a question over the viewer, belongs to that dialog.
 */
export function imageStepOfKey(
  press: StepKey,
  place: { readonly inTextField: boolean; readonly onTop: boolean },
): 1 | -1 | null {
  if (press.defaultPrevented || place.inTextField || !place.onTop) return null;
  if (press.altKey || press.ctrlKey || press.metaKey || press.shiftKey) return null;
  if (press.key === "ArrowRight") return 1;
  if (press.key === "ArrowLeft") return -1;
  return null;
}

export function closeImage(): void {
  set([], null);
}

/** The image that shows whole, or null. */
export function shownImages(): ShownImages | null {
  return shown;
}

/** Calls `listener` at each change of the shown image, until the returned function stops it. */
export function subscribeImage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The image that shows whole, or null. */
export function useShownImage(): ShownImages | null {
  return useSyncExternalStore(subscribeImage, shownImages);
}
