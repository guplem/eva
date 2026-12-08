/**
 * Plays the bubble morph (#1331) in the page. A change of the content, such as the first words of an answer, its
 * working line or its actions, makes the bubble grow or shrink to its new size, instead of a jump in one frame.
 */
import { type RefObject, useLayoutEffect } from "react";
import { durationMs } from "./send-morph.ts";
import { morphFrames, noteSize, type Size, sizeChanged, takeSize } from "./bubble-morph.ts";

/** Where a bubble's size comes from and goes to, when one element takes the place of another (#1053). */
export interface MorphHandoff {
  /** The key of the bubble that this one replaces. This bubble grows from its last size. */
  readonly takeFrom?: string | undefined;
  /** The key that notes the last size of this bubble, for the bubble that takes its place. */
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
 * Morphs the bubble `ref` each time its content changes its size. A new bubble shows at once, unless `handoff` names
 * the bubble that it replaces. Then it grows from the last size of that bubble.
 */
export function useBubbleMorph(ref: RefObject<HTMLElement | null>, handoff: MorphHandoff = {}): void {
  const { takeFrom, noteAs } = handoff;
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    let target = sizeOf(element);
    // React runs the cleanup of the bubble that leaves before this effect of the bubble that takes its place.
    const from = takeFrom === undefined ? undefined : takeSize(takeFrom, performance.now());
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
      // A change that keeps the size, such as a tick of the working clock or a streamed word, lets the morph go on as
      // it was. A start time runs it in this frame: play() would wait a frame, and each word would hold the morph back.
      const now = document.timeline.currentTime;
      if (active !== null && typeof time === "number" && typeof now === "number" && !sizeChanged(natural, target)) {
        active.startTime = now - time;
        return;
      }
      target = natural;
      running = sizeChanged(shown, natural) ? play(element, shown, natural) : null;
    });
    watcher.observe(element, { childList: true, subtree: true, characterData: true });
    // A change of the window, or an image that loads, resizes the bubble with no mutation. The bubble takes that size
    // at once, and a later morph starts from it.
    const resizes = new ResizeObserver(() => {
      if (!isMorphing()) target = sizeOf(element);
    });
    resizes.observe(element);
    return () => {
      watcher.disconnect();
      resizes.disconnect();
      // The bubble is still on the page here, so the size is the one that the person saw last, in a morph too.
      const last = sizeOf(element);
      if (noteAs !== undefined && last.width > 0) noteSize(noteAs, last, performance.now());
      running?.cancel();
    };
  }, [ref, takeFrom, noteAs]);
}
