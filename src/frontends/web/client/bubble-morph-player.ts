/**
 * Plays the bubble morph (#1331) in the page. A change of the content, such as the first words of an answer, its
 * working line or its actions, makes the bubble grow or shrink to its new size, instead of a jump in one frame.
 */
import { type RefObject, useLayoutEffect } from "react";
import { durationMs } from "./send-morph.ts";
import { morphFrames, noteSize, type Size, sizeChanged } from "./bubble-morph.ts";

/** Where a bubble's size comes from and goes to, when one element takes the place of another (#1053). */
export interface MorphHandoff {
  /** The size of the bubble that this one replaces. This bubble grows from it. */
  readonly from?: Size | undefined;
  /** The key that notes each size of this bubble, for the bubble that takes its place. */
  readonly noteAs?: string | undefined;
}

/** The size of the bubble as the page shows it now, in the middle of a morph too. */
function sizeOf(element: HTMLElement): Size {
  const box = element.getBoundingClientRect();
  return { width: box.width, height: box.height };
}

/**
 * Starts a morph from `from` to `to`, or returns null when the person asks for less motion.
 * Motion exception: the morph moves the width and the height. A scale would stretch the text and the corners.
 */
function play(element: HTMLElement, from: Size, to: Size): Animation | null {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const style = getComputedStyle(element);
  const duration = durationMs(style.getPropertyValue("--dur-medium")) ?? 220;
  const easing = style.getPropertyValue("--ease-out").trim() || "ease-out";
  return element.animate(morphFrames(from, to), { duration, easing });
}

/**
 * Morphs the bubble `ref` each time its content changes its size. A new bubble shows at once, unless `handoff` gives
 * the size of the bubble that it replaces. Then it grows from that size.
 */
export function useBubbleMorph(ref: RefObject<HTMLElement | null>, handoff: MorphHandoff = {}): void {
  const { from, noteAs } = handoff;
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    let target = sizeOf(element);
    const note = (): void => {
      if (noteAs !== undefined) noteSize(noteAs, target);
    };
    note();
    let running = from !== undefined && sizeChanged(from, target) ? play(element, from, target) : null;
    const isMorphing = (): boolean => running?.playState === "running";
    // A mutation, not a resize, starts a morph: the bubble resizes in each frame of its own morph. The callback runs
    // after the DOM changed and before the paint. So the bubble was last seen at the size of the running morph, or
    // else at the last target, and the new content never shows in a frame at the wrong size.
    const watcher = new MutationObserver(() => {
      const active = isMorphing() ? running : null;
      const shown = active === null ? target : sizeOf(element);
      const time = active?.currentTime ?? null;
      active?.cancel();
      const natural = sizeOf(element);
      // A change that keeps the size, such as a tick of the working clock, lets the morph go on as it was.
      if (active !== null && !sizeChanged(natural, target)) {
        active.currentTime = time;
        active.play();
        return;
      }
      target = natural;
      note();
      running = sizeChanged(shown, natural) ? play(element, shown, natural) : null;
    });
    watcher.observe(element, { childList: true, subtree: true, characterData: true });
    // A change of the window, or an image that loads, resizes the bubble with no mutation. The bubble takes that size
    // at once, and a later morph starts from it.
    const resizes = new ResizeObserver(() => {
      if (isMorphing()) return;
      target = sizeOf(element);
      note();
    });
    resizes.observe(element);
    return () => {
      watcher.disconnect();
      resizes.disconnect();
      running?.cancel();
    };
  }, [ref, from, noteAs]);
}
