/**
 * The exit fade (#1317). React removes a closed menu, dialog or toast at once. Just before that,
 * `exitFade` puts a still copy of it at the same place. The copy fades out and then leaves the page.
 * The copy takes no input, so a tap right after a close reaches the page below, and Eva never waits.
 */
import { useLayoutEffect, type RefObject } from "react";

/** The class of a copy that fades out. The style sheet gives each kind of element its own exit. */
export const exitGhostClass = "exit-ghost";

/** A copy that does not end its animation, such as in a hidden tab, leaves after this time. */
const ghostLifeMs = 1000;

/** A copy would reload a frame or play a medium again, so an element with one leaves at once. */
const liveParts = "iframe, video, audio, canvas, object, embed";

/** The attributes that name an element or point at one. A copy drops them. */
const copiedNames = ["id", "name", "for", "aria-label", "aria-labelledby", "aria-describedby", "title"];

/**
 * A ref for the root element of a menu, a dialog or a toast. React 19 calls the cleanup when the
 * element leaves the page, while the element is still in the page.
 */
export function exitFade(element: HTMLElement | null): (() => void) | undefined {
  if (element === null) return undefined;
  return () => {
    leaveGhost(element);
  };
}

/** Puts a fading copy of `element` beside it. Returns the copy, or null when the element leaves at once. */
export function leaveGhost(element: HTMLElement): HTMLElement | null {
  const parent = element.parentNode;
  if (parent === null || !element.isConnected) return null;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  if (element.querySelector(liveParts) !== null) return null;
  const ghost = element.cloneNode(true) as HTMLElement;
  const originals = [element, ...element.querySelectorAll<HTMLElement>("*")];
  const copies = [ghost, ...ghost.querySelectorAll<HTMLElement>("*")];
  for (const copy of copies) {
    // An id must stay unique, and a radio button with the same name would clear the checked one of its group.
    // The copy keeps its roles, which the style sheet reads, but no label: only the live page answers to one.
    for (const attribute of copiedNames) copy.removeAttribute(attribute);
  }
  copyTypedValues(originals, copies);
  ghost.classList.add(exitGhostClass);
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  parent.insertBefore(ghost, element.nextSibling);
  // A clone starts at the top of each scroll box. The copy keeps the place that the person saw.
  originals.forEach((original, index) => {
    const copy = copies[index];
    if (copy === undefined || (original.scrollTop === 0 && original.scrollLeft === 0)) return;
    copy.scrollTop = original.scrollTop;
    copy.scrollLeft = original.scrollLeft;
  });
  const remove = (): void => ghost.remove();
  ghost.addEventListener("animationend", (event) => event.target === ghost && remove());
  setTimeout(remove, ghostLifeMs);
  // React in strict mode removes an effect and adds it again, with the element still in the page. No copy then.
  queueMicrotask(() => {
    if (element.isConnected) remove();
  });
  return ghost;
}

/** A clone keeps the attributes of a field, not what the person typed or chose. */
function copyTypedValues(originals: readonly HTMLElement[], copies: readonly HTMLElement[]): void {
  originals.forEach((original, index) => {
    const copy = copies[index];
    if (original instanceof HTMLInputElement && copy instanceof HTMLInputElement) {
      copy.value = original.value;
      copy.checked = original.checked;
    } else if (
      (original instanceof HTMLTextAreaElement && copy instanceof HTMLTextAreaElement) ||
      (original instanceof HTMLSelectElement && copy instanceof HTMLSelectElement)
    ) {
      copy.value = original.value;
    }
  });
}

/** The exit fade for an element that already has a ref object, such as a menu that measures itself. */
export function useExitFade(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = ref.current;
    // A layout cleanup runs before React takes the element out of the page.
    if (element === null) return undefined;
    return () => {
      leaveGhost(element);
    };
  }, [ref]);
}
