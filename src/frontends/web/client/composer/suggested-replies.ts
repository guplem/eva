/**
 * The suggested replies of the message box (#1127). Eva ends an answer with `[[reply: <text>]]` lines, and the
 * empty box shows them as chips above it (#1166). A tap on a chip, or Tab for the first one, puts the reply in the box,
 * so the person can polish it (#1161). On a touch screen, a tap leaves the keyboard as it was (#1230).
 */
import type { ChatKind } from "../../../../shared/chat-kind.ts";
import { extractFileMarkers } from "../../../../shared/file-markers.ts";

/**
 * The replies that the newest answer of a chat offers, or none. A Project chat stays a plain harness
 * (AGENTS.md), so only a chat with Eva offers them. A failed or stopped answer offers none: the core
 * stores a stop as a failure.
 */
export function chatReplies(chat: {
  readonly kind: ChatKind;
  readonly closed: boolean;
  /** A turn runs, a sent message waits, or an approval or a question waits. */
  readonly busy: boolean;
  readonly newest: { readonly answerText: string; readonly failure: string | null } | undefined;
}): readonly string[] {
  const { kind, closed, busy, newest } = chat;
  if (kind !== "assistant" || closed || busy || newest?.failure !== null) return [];
  return extractFileMarkers(newest.answerText).replies;
}

/**
 * The replies that the box shows now. By default, any typed character hides them, also a space. A person can choose to
 * keep them while they type (#1191). A file hides them too, and a cleared box brings them back.
 */
export function shownReplies(
  replies: readonly string[],
  box: {
    readonly text: string;
    /** The count of attached files. */
    readonly files: number;
    readonly locked: boolean;
    /** The box sends, uploads a file or runs a text action. */
    readonly busy: boolean;
    /** True when the person chose to keep the replies while they type. */
    readonly keep: boolean;
  },
): readonly string[] {
  const typedAway = box.text !== "" && !box.keep;
  return !typedAway && box.files === 0 && !box.locked && !box.busy ? replies : [];
}

/** What the replies do when the person types in the box. */
export type RepliesWhileTyping = "hide" | "keep";

/** The behavior from before #1191. */
export const defaultRepliesWhileTyping: RepliesWhileTyping = "hide";

/** Each browser keeps its own choice, as with the send keys. */
const storageKey = "eva.replies-while-typing";

/** A private window, blocked storage or a broken value gives the default. */
export function readRepliesWhileTyping(): RepliesWhileTyping {
  try {
    const stored = localStorage.getItem(storageKey);
    return stored === "keep" || stored === "hide" ? stored : defaultRepliesWhileTyping;
  } catch {
    return defaultRepliesWhileTyping;
  }
}

export function saveRepliesWhileTyping(choice: RepliesWhileTyping): void {
  try {
    localStorage.setItem(storageKey, choice);
  } catch {
    // With blocked storage, the box keeps the default.
  }
}

/** The parts of a key press in the message box that decide whether Tab takes the suggestion. */
export interface SuggestionKey {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly isComposing: boolean;
  readonly keyCode: number;
}

/** The code that a browser gives a key press that an input method handles. */
const inputMethodKeyCode = 229;

/**
 * True when the key puts the suggestion in the box: a plain Tab while the empty box shows one and the mention list
 * is closed. Every other Tab moves the focus as before, so a keyboard user leaves the box with
 * Shift+Tab, or with Tab after one typed character.
 */
export function fillsSuggestion(
  press: SuggestionKey,
  /** `typed` is true when the box holds text. Tab then never replaces it with a kept reply (#1191). */
  state: { readonly shown: boolean; readonly mentionOpen: boolean; readonly typed: boolean },
): boolean {
  if (press.key !== "Tab" || press.isComposing || press.keyCode === inputMethodKeyCode) return false;
  if (press.shiftKey || press.ctrlKey || press.metaKey || press.altKey) return false;
  return state.shown && !state.mentionOpen && !state.typed;
}

/** The message box names the first reply and its key, so a screen reader user knows that Tab takes it. */
export function suggestionHint(reply: string): string {
  return `Suggested reply: ${reply}. Press Tab to put it in the box.`;
}
