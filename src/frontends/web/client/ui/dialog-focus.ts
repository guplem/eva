/**
 * The keyboard focus of a dialog: Tab stays inside the box while it is open, and the focus goes back to the place
 * that opened it. Without this, Tab reaches the page behind, and a close loses the place of the person.
 */
import { isTouchScreen } from "./touch-focus.ts";

const focusable = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "iframe",
  "audio[controls]",
  "video[controls]",
  "[contenteditable=true]",
  "[tabindex]",
].join(", ");

/**
 * Makes a stop of each long text that scrolls and holds no other stop, so the arrow keys can move it. Chrome stops
 * there by itself and Safari does not, so the attribute gives each browser the same stops.
 */
function stopAtScrollingText(box: HTMLElement): void {
  for (const element of box.querySelectorAll<HTMLElement>("*")) {
    if (element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth) continue;
    if (element.matches(focusable) || element.querySelector(focusable) !== null) continue;
    const { overflowX, overflowY } = getComputedStyle(element);
    if (/auto|scroll/.test(overflowX + overflowY)) element.tabIndex = 0;
  }
}

/** The parts of the box that Tab stops at, in order. Tab stops at one radio button of a group: the chosen one. */
function tabStops(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(focusable)].filter((element) => {
    if (element.tabIndex < 0 || element.getClientRects().length === 0 || element.matches(":disabled")) return false;
    if (!(element instanceof HTMLInputElement) || element.type !== "radio" || element.checked) return true;
    return box.querySelector(`input[type=radio][name="${CSS.escape(element.name)}"]:checked`) === null;
  });
}

/** Moves Tab from the last part of the box to the first, and back with Shift. */
export function keepTabInside(event: KeyboardEvent, box: HTMLElement): void {
  if (event.key !== "Tab" || event.defaultPrevented) return;
  stopAtScrollingText(box);
  const stops = tabStops(box);
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (first === undefined || last === undefined) return;
  const from = document.activeElement;
  // A menu of the dialog can live outside the box, and moves its own focus.
  const lost = from === null || from === document.body;
  if (event.shiftKey ? from === first || lost : from === last || lost) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

/** Gives the focus back to `opener` after a close, unless the close already moved it to another place. */
export function returnFocus(opener: Element | null): void {
  const now = document.activeElement;
  if (now !== null && now !== document.body) return;
  if (!(opener instanceof HTMLElement) || !opener.isConnected) return;
  // On a touch screen, the focus of a text field would raise the keyboard.
  if (isTouchScreen() && opener.matches("input, textarea, [contenteditable=true]")) return;
  opener.focus({ preventScroll: true });
}
