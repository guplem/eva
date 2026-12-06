/**
 * The focus rules of a tap that fills the message box, such as on a suggested reply (#1230) or a chat
 * suggestion (#1282). On a touch screen, the focus raises the keyboard, which covers the chat and moves the page.
 */

/** True on a screen whose main pointer is a finger, such as a phone or a tablet. */
export function isTouchScreen(): boolean {
  return window.matchMedia("(pointer: coarse)").matches;
}

/** Keeps the focus where it is on a tap of a button, so an open phone keyboard stays open. Use it on pointer down. */
export function keepFocus(event: { preventDefault(): void }): void {
  event.preventDefault();
}
