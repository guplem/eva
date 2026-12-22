/** The longer texts that the bot builds: the project list and an approval answer. */
import type { SessionEvent } from "../../shared/events.ts";
import { button, type InlineButton } from "./telegram-buttons.ts";
import { TelegramError } from "./telegram-api.ts";
import { type OutwardActionCategory, outwardActionWords } from "../../shared/outward-actions.ts";
import { describeProjectLines } from "../cli/client.ts";
import { messageLimit } from "./telegram-sender.ts";

export const closedChatText = "Eva closed this chat to reuse its clone. Start a new chat to go on.";

/** Room for the answer line, such as "Denied (timed out)", under an explained request. */
const answerRoom = 40;

/**
 * The text of a permission request with its explanation (#1338). A long command fills a message,
 * so the command gets shorter: the explanation and the answer line always fit.
 */
export function withExplanation(requestText: string, explanation: string): string {
  const tail = cutText(`\n\nWhat it does:\n${explanation}`, messageLimit - answerRoom - 200, "");
  return cutText(requestText, messageLimit - answerRoom - tail.length) + tail;
}

/**
 * The first text of a permission request. A long command gets shorter at once, so the answer line
 * that the close adds always fits: a cut answer line leaves Allow and Deny on the phone.
 */
export function requestText(toolName: string, where: string, summary: string): string {
  return cutText(`Eva wants to run ${toolName}${where}: ${summary}`, messageLimit - answerRoom);
}

/**
 * The text cut to at most `limit` UTF-16 units, with the mark at its end. A cut never splits a
 * surrogate pair: Telegram refuses a lone half.
 */
export function cutText(text: string, limit: number, mark = "…"): string {
  if (text.length <= limit) return text;
  let end = limit - mark.length;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end) + mark;
}

/** At most this many projects in one /projects answer: a longer list is hard to read on a phone. */
const projectListLimit = 20;

/**
 * The /projects answer: whole projects only, within one message, and a note on what was left out.
 * `shown` counts the projects in the text, the first ones of the list.
 */
export function fitProjects(projects: Parameters<typeof describeProjectLines>[0]): {
  readonly text: string;
  readonly shown: number;
} {
  const lines: string[] = [];
  let shown = 0;
  for (const project of projects.slice(0, projectListLimit)) {
    const block = describeProjectLines([project]);
    // The first project always shows; send() cuts it if it alone passes Telegram's size.
    if (shown > 0 && [...lines, ...block].join("\n").length > messageLimit) break;
    lines.push(...block);
    shown += 1;
  }
  if (projects.length === 0) return { text: describeProjectLines([]).join("\n"), shown: 0 };
  const left = projects.length - shown;
  const more = left > 0 ? [`…and ${String(left)} more. Add words to narrow the search.`] : [];
  return { text: [...lines, ...more].join("\n"), shown };
}

export function approvalAnswerText(event: Extract<SessionEvent, { kind: "approval_resolved" }>): string {
  if (event.answer === "allow") return "Allowed";
  if (event.stopped === true) return "Stopped";
  return event.timedOut ? "Denied (timed out)" : "Denied";
}

/** Allow and Deny always show. A request with categories adds "Do not ask again" on its own row. */
export function approvalKeyboard(
  requestId: string,
  categories: readonly OutwardActionCategory[],
): { inline_keyboard: InlineButton[][] } {
  const rows = [[button("Allow", `a:${requestId}:allow`, "success"), button("Deny", `a:${requestId}:deny`, "danger")]];
  if (categories.length > 0) rows.push([{ text: "Do not ask again", callback_data: `a:${requestId}:always` }]);
  return { inline_keyboard: rows };
}

/** The question before a level changes for good. It names every category of the request. */
export function alwaysConfirmText(categories: readonly OutwardActionCategory[]): string {
  const actions = categories.map((category) => outwardActionWords[category].title).join(", ");
  return (
    `Eva will do these with no question from now on: ${actions}. Are you sure? ` +
    "You can change this any time in Settings > AI engines > Actions that reach other people."
  );
}

/** The answer when Telegram refuses a new topic. A reason often ends with no period, so it gets one. */
export function topicNotOpenedText(reason: string, retry: string): string {
  return `Telegram did not open the topic: ${reason.replace(/(?<![.!?])$/, ".")} ${retry}.`;
}

/** Why Telegram gave no topic: the chat has none, the bot may not open one, or another failure. */
export type TopicRefusal = "no_topics" | "no_rights" | "failed";

/**
 * Only a chat with no topics may reset the main chat (lesson 61). Telegram gives no structured
 * field for the reason, so its description is the only signal. In a group, an unknown 400 counts
 * as a failure: the main chat then keeps its history. A private chat (a positive id) has no
 * admins, and the wording of its refusal is not known, so any refusal there means no topics.
 * Otherwise /new would fail for ever, or tell the person to make the bot a group admin.
 */
export function topicRefusalOf(error: unknown, chatId: number): TopicRefusal {
  if (!(error instanceof TelegramError)) return "failed";
  const noRights = /not enough rights|CHAT_ADMIN_REQUIRED|RIGHT_FORBIDDEN/i.test(error.description);
  if (chatId > 0) return error.code === 400 || noRights ? "no_topics" : "failed";
  if (noRights) return "no_rights";
  if (error.code !== 400) return "failed";
  return /not a forum|CHAT_NOT_FORUM|FORUM_DISABLED|supergroups? (and channel chats )?only|only for supergroups/i.test(
    error.description,
  )
    ? "no_topics"
    : "failed";
}

/** The answer when the bot is in a group with topics but may not open one. */
export const noTopicRightsText =
  "Eva cannot open a topic here. Make the bot an admin of the group, with the right to manage topics.";
