/**
 * Scrolls the chat to the sent message while the send morph flies (#943, #1585). Without it, the chat jumps there in one
 * frame. Here the chat moves with the morph, so the bubble lands in its place as one motion.
 */
import { glideAt } from "./send-morph.ts";

/** The glides that run now, by scroll box, with the function that ends each one. */
const running = new WeakMap<Element, () => void>();

/** The person's own scroll ends the glide, so Eva never fights the person. A tap or a key press does not: it moves no chat. */
const personEvents = ["wheel", "touchmove"] as const;

/** True while a glide owns the scroll of `box`. The chat must not snap then: the glide gets there. */
export function isGliding(box: Element): boolean {
  return running.has(box);
}

/** Ends the glide of `box`, such as when the view shows another chat. */
export function stopGlide(box: Element): void {
  running.get(box)?.();
}

/**
 * Starts to scroll `box` to `target`, over `duration` milliseconds. The target is read again each frame, because the
 * content above it can change while the glide runs. `onEnd` hears whether a scroll of the person ended it.
 * With no duration, the box jumps there at once.
 */
export function startGlide(
  box: HTMLElement,
  target: () => number | null,
  duration: number,
  onEnd: (byPerson: boolean) => void,
): void {
  stopGlide(box);
  let frame = 0;
  let started: number | null = null;
  const from = box.scrollTop;
  const end = (): void => {
    cancelAnimationFrame(frame);
    for (const name of personEvents) window.removeEventListener(name, byPerson, true);
    running.delete(box);
  };
  // A scroll of the text in the message box moves no chat.
  const byPerson = (event: Event): void => {
    if (event.target instanceof Element && event.target.closest(".composer") !== null) return;
    end();
    onEnd(true);
  };
  const step = (now: number): void => {
    const to = box.isConnected ? target() : null;
    if (to === null) {
      end();
      return;
    }
    started ??= now;
    const time = duration <= 0 ? 1 : Math.min(1, (now - started) / duration);
    box.scrollTop = from + (to - from) * glideAt(time);
    if (time < 1) frame = requestAnimationFrame(step);
    else {
      end();
      onEnd(false);
    }
  };
  running.set(box, end);
  for (const name of personEvents) window.addEventListener(name, byPerson, { capture: true, passive: true });
  if (duration <= 0) step(0);
  else frame = requestAnimationFrame(step);
}
