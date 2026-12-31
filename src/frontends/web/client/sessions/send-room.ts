/**
 * Measures and moves the chat view for a sent message (#1585). The branch gets a lowest height, so the message can
 * reach the top of the view before an answer exists. The answer then grows into that free room, and neither the
 * height of the content nor the scroll changes until it is longer than the view.
 */
import { stopGlide } from "../composer/send-glide.ts";
import { messageScroll } from "./chat-place.ts";

/** The chats with a send that no view has shown yet. The first message of a new chat waits for the chat's own page. */
const sends = new Set<string>();

/** Notes that the person sent a message to the chat. Call it before the message shows. */
export function noteSend(chatId: string): void {
  sends.add(chatId);
}

/** True, one time, for a send to the chat. */
export function takeSend(chatId: string): boolean {
  return sends.delete(chatId);
}

/** The place of the newest message of the person among all of them, or null when the chat has none. */
export function newestMessageIndex(box: Element): number | null {
  const count = box.querySelectorAll(".branch .msg.me").length;
  return count === 0 ? null : count - 1;
}

/**
 * The message of the person at `index`. React draws a sent message up to three times, so the index finds it and not
 * the element.
 */
function messageAt(box: Element, index: number): Element | undefined {
  return box.querySelectorAll(".branch .msg.me")[index];
}

/** The message just before the sent one, such as an answer that still grows above a message that waits. */
export function messageBefore(box: Element, index: number): Element | null {
  const sent = messageAt(box, index);
  if (sent === undefined) return null;
  const all = [...box.querySelectorAll(".branch .msg")];
  return all[all.indexOf(sent) - 1] ?? null;
}

/** The newest message of the chat, of the person or of Eva. */
export function newestMessage(box: Element): Element | null {
  return [...box.querySelectorAll(".branch .msg")].at(-1) ?? null;
}

/** The scroll that shows the sent message at its place, or null when the chat has no message at `index`. */
export function sentMessageScroll(box: HTMLElement, index: number): number | null {
  const sent = messageAt(box, index);
  const branch = branchOf(box);
  if (sent === undefined || branch === null) return null;
  const start = box.getBoundingClientRect().top - box.scrollTop;
  const place = sent.getBoundingClientRect();
  return messageScroll({
    top: place.top - start,
    bottom: place.bottom - start,
    padding: Number.parseFloat(getComputedStyle(box).paddingTop) || 0,
    gap: Number.parseFloat(getComputedStyle(branch).rowGap) || 0,
    visible: box.clientHeight,
  });
}

function branchOf(box: Element): HTMLElement | null {
  return box.querySelector<HTMLElement>(".branch");
}

/** Makes the branch tall enough for the view to scroll to `top`. The message box stays at the bottom of the view. */
export function makeRoom(box: HTMLElement, top: number): void {
  const branch = branchOf(box);
  if (branch === null) return;
  const above = branch.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  const height = `${String(Math.ceil(top + box.clientHeight - above))}px`;
  if (branch.style.minHeight !== height) branch.style.minHeight = height;
}

/** The views whose next scroll event comes from a scroll of Eva that keeps a place. */
const keptPlaces = new WeakSet<Element>();

/**
 * Scrolls `box` by `top` px to keep a part at its place on the screen, such as a switch that changed the height of the
 * text above it. This scroll says nothing about the person: a view near its end must not start to follow its newest
 * message because of it, or the next snap moves the part away.
 * `scrollBefore` is the scroll of the view before the change. Shorter content makes the browser move the view by
 * itself, and that move is no scroll of the person either.
 */
export function scrollToKeepPlace(box: HTMLElement, top: number, scrollBefore: number): void {
  // The glide of a send still runs for a moment after the chat looks still. Its last frame would pull the view back.
  if (top !== 0) stopGlide(box);
  const target = box.scrollTop + top;
  // The text grew into the free room of a send, so the view has no scroll left to follow it.
  const hasRoom = (branchOf(box)?.style.minHeight ?? "") !== "";
  if (hasRoom && target > box.scrollHeight - box.clientHeight) makeRoom(box, target);
  box.scrollBy({ top, behavior: "instant" });
  // A view that did not move sends no event, so the mark would wait for a scroll of the person.
  if (box.scrollTop !== scrollBefore) keptPlaces.add(box);
}

/** True between a scroll of `scrollToKeepPlace` and its scroll event. */
export function keepsPlace(box: Element): boolean {
  return keptPlaces.has(box);
}

/** True, one time, for the scroll event of `scrollToKeepPlace`. The follow of the view stays as it was. */
export function takeKeptPlace(box: Element): boolean {
  return keptPlaces.delete(box);
}
