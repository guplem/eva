/**
 * The math of the bubble morph (#1331): an answer bubble that changes its size grows or shrinks to it, so it never jumps.
 * `bubble-morph-player.ts` plays it in the page.
 */

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** True when the bubble changed by a pixel or more. A smaller change is a rounding difference that nobody sees. */
export function sizeChanged(from: Size, to: Size): boolean {
  return Math.abs(from.width - to.width) >= 1 || Math.abs(from.height - to.height) >= 1;
}

/** The frames of a morph. The content that does not fit yet is cut at the bubble's edge, and the bubble uncovers it. */
export function morphFrames(from: Size, to: Size): Keyframe[] {
  return [from, to].map((size) => ({
    width: `${String(size.width)}px`,
    height: `${String(size.height)}px`,
    overflow: "clip",
  }));
}

/** The newest size of each running answer, by its key in `shown-messages.ts`, oldest first. */
const sizes = new Map<string, Size>();
const kept = 20;

/** Notes the size of the running answer `key`. Its stored copy takes its place at the turn end, and grows from here. */
export function noteSize(key: string, size: Size): void {
  sizes.delete(key);
  sizes.set(key, size);
  if (sizes.size > kept) sizes.delete(sizes.keys().next().value ?? key);
}

/** The last size of the running answer `key`, or undefined. Each note answers once. */
export function takeSize(key: string): Size | undefined {
  const size = sizes.get(key);
  sizes.delete(key);
  return size;
}

/** Empties the list. */
export function forgetSizes(): void {
  sizes.clear();
}
