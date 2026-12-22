/**
 * The text that waits in the message box of a chat that does not exist yet. The home page (#761) and the New chat
 * page of Chats (#1037) share it, so a text never gets lost between them. Eva puts a text there for the person to
 * send: a mention of a project (issues 657 and 668), or the text of a widget (#696). Eva never sends it, and she
 * keeps the text that the person typed before. A share from the Android share menu goes to this box or to the box of
 * a chat that exists (#1391).
 */
import { goTo } from "../ui/back-layers.ts";
import { unsentTexts } from "../composer/page-unsent-texts.ts";
import { assistantChatAddressOf, newChatPageId } from "../app/navigation.ts";
import { isTextField } from "../ui/keyboard-watch.ts";
import { askFocus, clearTextSource, noteFill } from "../composer/text-sources.ts";
import { filledText } from "./new-chat.ts";
import { isTouchScreen } from "../ui/touch-focus.ts";
import { pendingFiles } from "../composer/pending-files.ts";
import { dropShare, shareWaits, takeShare } from "./shared-items.ts";
import { textAfterTyped } from "../widgets/widget-asks.ts";

/** The key of the unsent text of a new chat, which has no chat yet. A chat id never takes it. */
export const newChatTextKey = "new-chat";

/** The key of the shared files that wait for the box of the New chat page. The home page's box never takes them. */
export const sharedFilesKey = "shared";

/**
 * Changes the unsent text of a new chat and opens the page at `address`: the New chat page by default. A widget
 * gives the home page, where it shows. `source` names who wrote the new text, such as a widget, and the box shows it.
 */
export function fillNewChat(
  change: (typed: string) => string,
  source?: string,
  address = assistantChatAddressOf(newChatPageId),
): void {
  unsentTexts.set(newChatTextKey, change(unsentTexts.get(newChatTextKey)));
  noteFill(newChatTextKey, source);
  goTo(address);
}

/**
 * Puts a message suggestion in the box with this draft key, after the typed text (#1231). Eva sends nothing: the
 * person checks the text and sends it. `summary` is the text that the box starts with, if any. `button` is the
 * suggestion that the person tapped. On a computer the box takes the focus. On a touch screen it takes the focus
 * only when a text field or the button has it, so the tap never raises the keyboard (#1282).
 */
export function fillSuggestion(draftKey: string, text: string, summary: string | null = null, button?: Element): void {
  // Before the fill: the render of the new text can move the focus.
  const focused = document.activeElement;
  const takesFocus = !isTouchScreen() || isTextField(focused) || (button !== undefined && focused === button);
  unsentTexts.set(draftKey, filledText(unsentTexts.find(draftKey), summary, text));
  if (takesFocus) askFocus(draftKey);
  else clearTextSource(draftKey);
}

/**
 * Puts a share from the Android share menu in the box of a new chat (#1300). The text goes after the typed text, and
 * its chip says that it comes from another app, so a share that the person did not make shows as such. Eva sends
 * nothing. A page without the browser's caches, such as one over plain HTTP, has no share.
 */
export function takeShareIntoNewChat(): void {
  if (typeof caches === "undefined") return;
  void takeShare({
    caches,
    sync: () => unsentTexts.sync(),
    fillText: (text) => {
      fillNewChat((typed) => textAfterTyped(typed, text), "another app");
    },
    offerFiles: (files) => {
      pendingFiles.offer(sharedFilesKey, files);
    },
  });
}

/**
 * Puts a share in the box of a chat that exists (#1391). Each branch of a chat has its own box, so the id of the
 * branch that opens keys the text and the files. The text goes after the typed text, with the same chip as in a new
 * chat. Eva sends nothing.
 */
export async function takeShareIntoChat(branchId: string): Promise<void> {
  if (typeof caches === "undefined") return;
  await takeShare({
    caches,
    sync: () => unsentTexts.sync(),
    fillText: (text) => {
      unsentTexts.set(branchId, textAfterTyped(unsentTexts.get(branchId), text));
      noteFill(branchId, "another app");
    },
    offerFiles: (files) => {
      pendingFiles.offer(branchId, files);
    },
  });
}

/** True when a share waits for the person to pick where it goes. A page without the browser's caches has none. */
export function waitingShare(): Promise<boolean> {
  return typeof caches === "undefined" ? Promise.resolve(false) : shareWaits(caches);
}

/** Drops the waiting share: the person cancelled it. */
export function cancelShare(): Promise<void> {
  return typeof caches === "undefined" ? Promise.resolve() : dropShare(caches);
}
