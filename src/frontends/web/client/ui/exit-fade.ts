/**
 * The exit fade (#1317). React removes a closed menu, dialog or toast at once. Just before that,
 * `exitFade` puts a still copy of it at the same place. The copy fades out and then leaves the page.
 * The copy takes no input, so a tap right after a close reaches the page below, and Eva never waits.
 */
import { useCallback, type RefObject } from "react";

/** The class of a copy that fades out. The style sheet gives each kind of element its own exit. */
const exitGhostClass = "exit-ghost";

/** Each dialog that is still open. A fading copy keeps its role for the style sheet, but it is not a dialog. */
export const openDialogSelector = '[role="dialog"]:not(.exit-ghost, .exit-ghost *)';

/** A copy that does not end its animation, such as in a hidden tab, leaves after this time. */
const ghostLifeMs = 1000;

/** A copy would reload a frame or play a medium again, so an element with one leaves at once. */
const liveParts = "iframe, video, audio, canvas, object, embed";

/** The attributes that name an element or point at one. A copy drops them. */
const copiedNames = ["id", "name", "for", "aria-label", "aria-labelledby", "aria-describedby", "aria-modal", "title"];

/** The values that a running animation of a part can hold. The copy keeps them, so a part does not jump. */
const animatedValues = ["opacity", "transform", "stroke-dashoffset"];

/**
 * A browser that a test drives reads the text of each element, also of a fading copy, so a locator would find
 * two. It gets no copy, unless a test of the exit fade sets this key in the local storage to "on".
 */
const exitFadeTestKey = "eva-exit-fade-in-tests";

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

/** `exitFade` for an element that also needs a ref object, such as a menu that measures itself. */
export function useExitFadeRef<T extends HTMLElement>(ref: RefObject<T | null>): (element: T | null) => () => void {
  return useCallback(
    (element: T | null) => {
      ref.current = element;
      return () => {
        ref.current = null;
        if (element !== null) leaveGhost(element);
      };
    },
    [ref],
  );
}

/** Puts a fading copy of `element` beside it. Returns the copy, or null when the element leaves at once. */
export function leaveGhost(element: HTMLElement): HTMLElement | null {
  const parent = element.parentNode;
  if (!element.isConnected || parent === null) return null;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  if (navigator.webdriver && localStorage.getItem(exitFadeTestKey) !== "on") return null;
  if (element.querySelector(liveParts) !== null) return null;
  // React removes the element in its commit. An error here would stop the whole page, so a failed copy only skips the fade.
  try {
    return placeGhost(element, parent);
  } catch {
    return null;
  }
}

function placeGhost(element: HTMLElement, parent: ParentNode): HTMLElement {
  const ghost = element.cloneNode(true) as HTMLElement;
  const originals = [element, ...element.querySelectorAll<HTMLElement>("*")];
  const copies = [ghost, ...ghost.querySelectorAll<HTMLElement>("*")];
  // An id must stay unique, and a radio button with the same name would clear the checked one of its group.
  // The copy keeps its roles, which the style sheet reads, but no label: only the live page answers to one.
  for (const copy of copies) for (const attribute of copiedNames) copy.removeAttribute(attribute);
  copyLiveState(originals, copies);
  // A copy in the flow, such as a toast in its stack, would hold its place, and the others would jump when it goes.
  const position = getComputedStyle(element).position;
  if (position === "static" || position === "relative") {
    ghost.style.position = "absolute";
    ghost.style.top = `${String(element.offsetTop)}px`;
    ghost.style.left = `${String(element.offsetLeft)}px`;
    ghost.style.width = `${String(element.offsetWidth)}px`;
    ghost.style.margin = "0";
  }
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
  // React in strict mode removes a ref and adds it again, with the element still in the page. No copy then.
  queueMicrotask(() => {
    if (element.isConnected) remove();
  });
  return ghost;
}

/**
 * A clone keeps the attributes of a field, not what the person typed or chose. It also starts each
 * animation of its parts again, such as the timer ring of a toast. The copy keeps where each one was.
 */
function copyLiveState(originals: readonly HTMLElement[], copies: readonly HTMLElement[]): void {
  originals.forEach((original, index) => {
    const copy = copies[index];
    if (copy === undefined) return;
    // A file field refuses a value that a script gives it.
    if (original instanceof HTMLInputElement && copy instanceof HTMLInputElement && original.type !== "file") {
      copy.value = original.value;
      copy.checked = original.checked;
    } else if (
      (original instanceof HTMLTextAreaElement && copy instanceof HTMLTextAreaElement) ||
      (original instanceof HTMLSelectElement && copy instanceof HTMLSelectElement)
    ) {
      copy.value = original.value;
    }
    if (original.getAnimations().length === 0) return;
    const now = getComputedStyle(original);
    for (const property of animatedValues) copy.style.setProperty(property, now.getPropertyValue(property));
  });
}
