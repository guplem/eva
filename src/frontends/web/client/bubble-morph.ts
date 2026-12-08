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

/**
 * How long a noted size waits for its stored copy, in milliseconds. The running answer leaves the page in the same
 * render that draws its stored copy. A size that waits longer belongs to a chat that the person left, and a chat that
 * opens shows its bubbles at once.
 */
export const handoffMs = 500;

/** The last size of each running answer that left the page, by its key in `shown-messages.ts`, oldest first. */
const sizes = new Map<string, { readonly size: Size; readonly at: number }>();
const kept = 20;

/** Notes the size of the running answer `key` at the time `at`, as it leaves the page. Its stored copy grows from here. */
export function noteSize(key: string, size: Size, at: number): void {
  sizes.delete(key);
  sizes.set(key, { size, at });
  if (sizes.size > kept) sizes.delete(sizes.keys().next().value ?? key);
}

/** The size of the running answer `key` when it left the page just before `at`, or undefined. Each note answers once. */
export function takeSize(key: string, at: number): Size | undefined {
  const noted = sizes.get(key);
  sizes.delete(key);
  return noted !== undefined && at - noted.at <= handoffMs ? noted.size : undefined;
}

/** Empties the list. */
export function forgetSizes(): void {
  sizes.clear();
}
