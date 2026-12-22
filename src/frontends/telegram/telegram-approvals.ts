/**
 * Permission requests in Telegram: a card with Allow and Deny, the explanation under the command,
 * the close that shows the answer, and the cards that a button press, a restart or /status finds.
 * The questions of the model live in `telegram-questions.ts`; this class routes them there.
 */
import type { Eva } from "../../core/eva.ts";
import type { Explanations } from "../../core/sessions/explanations.ts";
import { button } from "./telegram-buttons.ts";
import type { DeviceLoginRequest } from "../../core/remote-access/device-logins.ts";
import type { PendingApproval } from "../../core/sessions/session-approvals.ts";
import type { SessionEvent } from "../../shared/events.ts";
import { approvalExplains, type OutwardActionCategory } from "../../shared/outward-actions.ts";
import { editCard, removeButtons } from "./telegram-cards.ts";
import type { ButtonPress } from "./telegram-messages.ts";
import type { TelegramQuestions } from "./telegram-questions.ts";
import { telegramMessageLimit, type TelegramSender } from "./telegram-sender.ts";
import {
  alwaysConfirmText,
  approvalAnswerText,
  approvalKeyboard,
  cutText,
  requestText,
  withExplanation,
} from "./telegram-texts.ts";

/** The open problem when Telegram did not take a card, so the person learns that a request waits. */
const unshownProblemKey = "telegram_request";
const closedText = "This request is closed.";
const showAgainData = "w:again";

/** What a card shows: an `approval_needed` event, or a request that waits in the core. */
export type ApprovalCard = Pick<PendingApproval, "requestId" | "toolName" | "summary" | "questions" | "categories">;

/** A card in the chat, by request id, so the answer can replace its buttons. */
interface SentCard {
  readonly chatId: number;
  readonly messageId: number;
  /** Grows when the explanation of the request comes. */
  text: string;
  readonly categories: readonly OutwardActionCategory[];
  /** True while "Do not ask again" asks to confirm. */
  confirming: boolean;
  /** The edit that adds the explanation, while Telegram has not taken it. */
  explaining?: Promise<void>;
}

export interface TelegramApprovalsOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  readonly questions: TelegramQuestions;
  /** Where a chat lives in Telegram, or null for a chat that lives elsewhere. */
  readonly placeOf: (sessionId: string) => { readonly chatId: number; readonly topicId: number | null } | null;
  /** The paired chat, which shows the requests of a chat that lives elsewhere. */
  readonly pairedChat: () => number | null;
  /** Runs a send after the earlier sends of the same chat, so a card never overtakes its text. */
  readonly inOrder: (sessionId: string, send: () => Promise<void>) => Promise<void>;
}

export class TelegramApprovals {
  private readonly options: TelegramApprovalsOptions;
  private readonly cards: Map<string, SentCard>;
  /** The requests whose card Telegram did not take, so their problem stays open until each shows. */
  private readonly unshown: Set<string>;

  constructor(options: TelegramApprovalsOptions) {
    this.options = options;
    this.cards = new Map();
    this.unshown = new Set();
  }

  /**
   * Shows a request, or the questions of the model. A send that fails goes once more. Then the
   * turn would wait with no sign on the phone, so an open problem names /status, which shows it again.
   */
  async show(chatId: number, topicId: number | null, card: ApprovalCard, chatTitle: string | null): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (await this.send(chatId, topicId, card, chatTitle)) {
        this.shown(card.requestId);
        return;
      }
    }
    this.unshown.add(card.requestId);
    this.options.eva.problems.report(unshownProblemKey, {
      level: "warn",
      message: "Telegram did not show a request that waits for your answer. Send /status in Telegram to show it again.",
      resolvedMessage: "Telegram shows every request that waits for your answer.",
    });
  }

  /** The end of a request: its card shows the answer and loses its buttons. */
  async resolved(event: Extract<SessionEvent, { kind: "approval_resolved" }>): Promise<void> {
    this.shown(event.requestId);
    if (this.options.questions.has(event.requestId)) await this.options.questions.close(event);
    else await this.close(event.requestId, approvalAnswerText(event));
  }

  /** True when the chat shows the buttons of this permission request. */
  showsCard(requestId: string): boolean {
    return this.cards.has(requestId);
  }

  /** The /status line and its button, or null when no request waits. */
  statusLine(): { readonly text: string; readonly replyMarkup: unknown } | null {
    const count = this.waiting().length;
    if (count === 0) return null;
    return {
      text: count === 1 ? "1 request waits for your answer." : `${String(count)} requests wait for your answer.`,
      replyMarkup: { inline_keyboard: [[{ text: "Show them again", callback_data: showAgainData }]] },
    };
  }

  /** "Show them again": a new card for each waiting request, in the topic of its chat or in the paired chat. */
  async showWaiting(query: ButtonPress): Promise<void> {
    const waiting = this.waiting();
    await this.answerPress(query, waiting.length === 0 ? "No request waits." : null);
    const pairedChat = this.options.pairedChat();
    for (const pending of waiting) {
      const place = this.options.placeOf(pending.sessionId);
      const chatId = place?.chatId ?? pairedChat;
      if (chatId === null) continue;
      const title = place === null ? this.titleOf(pending.sessionId) : null;
      await this.options.inOrder(pending.sessionId, () => this.show(chatId, place?.topicId ?? null, pending, title));
    }
  }

  /** A press of Allow, Deny or a "Do not ask again" step. It answers the press itself. */
  async press(query: ButtonPress, requestId: string, step: string | undefined): Promise<void> {
    const pending = this.waiting().find((approval) => approval.requestId === requestId);
    if (pending === undefined) {
      // The web app answered first, the turn ended or Eva restarted: nothing waits for this answer.
      await this.answerPress(query, closedText);
      await this.removeOldButtons(query);
      return;
    }
    this.adopt(query, pending, step);
    if (step === "allow" || step === "deny") {
      // As below: the note follows the answer, and a throw still stops the spinner.
      let answered = false;
      try {
        this.options.eva.sessions.answerApproval(requestId, step);
        answered = true;
      } finally {
        await this.answerPress(query, answered ? (step === "allow" ? "Allowed" : "Denied") : null);
      }
      return;
    }
    if (step === "always-yes") {
      // "Allowed" must follow the save. A throw still stops the spinner.
      let saved = false;
      try {
        this.options.eva.chats.allowApprovalAlways(requestId);
        saved = true;
      } finally {
        await this.answerPress(query, saved ? "Allowed" : null);
      }
      return;
    }
    await this.answerPress(query, null);
    if (step === "always" || step === "back") await this.showStep(requestId, step);
  }

  /** A press of a question button. The note depends on the press, so the answer to the press waits for it. */
  async pressQuestion(
    query: ButtonPress,
    requestId: string,
    step: string | undefined,
    choice: string | undefined,
  ): Promise<void> {
    let note: string | null = null;
    try {
      if (this.options.questions.has(requestId)) note = await this.options.questions.press(requestId, step, choice);
      else {
        // A card from before a restart: the bot lost its answers so far, so /status shows it again.
        const waits = this.waiting().some((pending) => pending.requestId === requestId);
        note = waits
          ? "This question waits on an older card. Send /status to show it again."
          : "This question is closed.";
        await this.removeOldButtons(query);
      }
    } finally {
      await this.answerPress(query, note);
    }
  }

  /** Asks the paired chat whether a new browser may open the web UI; the page shows the same code. */
  async askDeviceLogin(chatId: number, request: DeviceLoginRequest): Promise<void> {
    const text = `A browser wants to open Eva (code ${request.code}, account ${request.account}). Allow?`;
    const messageId = await this.options.sender.send(chatId, null, text, {
      inline_keyboard: [
        [button("Allow", `l:${request.id}:allow`, "success"), button("Deny", `l:${request.id}:deny`, "danger")],
      ],
    });
    if (messageId !== null) this.cards.set(request.id, { chatId, messageId, text, categories: [], confirming: false });
  }

  /** Shows the answer in the card; an edit with no keyboard removes the buttons. */
  async close(requestId: string, answerText: string): Promise<void> {
    const card = this.cards.get(requestId);
    if (card === undefined) return;
    this.cards.delete(requestId);
    await card.explaining;
    await editCard(this.options.sender, "editMessageText", {
      chat_id: card.chatId,
      message_id: card.messageId,
      text: `${cutText(card.text, telegramMessageLimit - answerText.length - 2)}\n\n${answerText}`,
    });
  }

  /** Sends one card. A card of the same request moves here, and the old one loses its buttons. */
  private async send(
    chatId: number,
    topicId: number | null,
    card: ApprovalCard,
    chatTitle: string | null,
  ): Promise<boolean> {
    if (card.questions !== undefined) return this.options.questions.show(chatId, topicId, card, chatTitle);
    const where = chatTitle === null ? "" : ` (in “${chatTitle}”)`;
    const text = requestText(card.toolName, where, card.summary);
    const categories = card.categories ?? [];
    const messageId = await this.options.sender.send(
      chatId,
      topicId,
      text,
      approvalKeyboard(card.requestId, categories),
    );
    if (messageId === null) return false;
    const old = this.cards.get(card.requestId);
    this.cards.set(card.requestId, { chatId, messageId, text, categories, confirming: false });
    if (old !== undefined) {
      // A late explanation edit would bring the old buttons back.
      await old.explaining;
      await removeButtons(this.options.sender, old.chatId, old.messageId);
    }
    if (approvalExplains(card.toolName, card.summary)) void this.addExplanation(card.requestId);
    return true;
  }

  /**
   * Adds the plain-words explanation under the command (#1338). The core keeps one answer for each
   * request, so the web app and this bot share one model call. A failure leaves the message as it is.
   */
  private async addExplanation(requestId: string): Promise<void> {
    let result: Awaited<ReturnType<Explanations["approval"]>>;
    try {
      result = await this.options.eva.explanations.approval(requestId);
    } catch {
      // The request has an answer already.
      return;
    }
    const card = this.cards.get(requestId);
    if (!result.ok || card === undefined) return;
    card.text = withExplanation(card.text, result.text);
    // Cancel shows the new text, so the confirm step stays on the screen.
    if (card.confirming) return;
    // The answer waits for this edit, so a retried edit never brings the buttons back after it.
    card.explaining = editCard(this.options.sender, "editMessageText", {
      chat_id: card.chatId,
      message_id: card.messageId,
      text: card.text,
      reply_markup: approvalKeyboard(requestId, card.categories),
    });
    await card.explaining;
  }

  /**
   * "Do not ask again" changes a setting for good, so its press only asks to confirm. Cancel
   * restores the first question. Neither answers the approval.
   */
  private async showStep(requestId: string, step: "always" | "back"): Promise<void> {
    const card = this.cards.get(requestId);
    if (card === undefined || card.categories.length === 0) return;
    const confirming = step === "always";
    card.confirming = confirming;
    await editCard(this.options.sender, "editMessageText", {
      chat_id: card.chatId,
      message_id: card.messageId,
      text: confirming ? alwaysConfirmText(card.categories) : card.text,
      reply_markup: confirming
        ? {
            inline_keyboard: [
              [
                button("Yes, do not ask again", `a:${requestId}:always-yes`, "danger"),
                { text: "Cancel", callback_data: `a:${requestId}:back` },
              ],
            ],
          }
        : approvalKeyboard(requestId, card.categories),
    });
  }

  /**
   * After a restart the bot has no record of a card, so the press names it: the close then edits
   * it. A card in its confirm step shows the confirm text, so the request text is built again.
   */
  private adopt(query: ButtonPress, pending: PendingApproval, step: string | undefined): void {
    const message = query.message;
    if (this.cards.has(pending.requestId) || message?.message_id === undefined) return;
    const built = requestText(pending.toolName, "", pending.summary);
    const confirming = step === "always-yes" || step === "back";
    this.cards.set(pending.requestId, {
      chatId: message.chat.id,
      messageId: message.message_id,
      text: confirming ? built : (message.text ?? built),
      categories: pending.categories ?? [],
      confirming,
    });
  }

  private async removeOldButtons(query: ButtonPress): Promise<void> {
    const message = query.message;
    if (message?.message_id !== undefined)
      await removeButtons(this.options.sender, message.chat.id, message.message_id);
  }

  private answerPress(query: ButtonPress, text: string | null): Promise<void> {
    return this.options.sender.quietCall("answerCallbackQuery", {
      callback_query_id: query.id,
      ...(text === null ? {} : { text }),
    });
  }

  /** A card shows, or its request ended: the problem closes once no request lacks its card. */
  private shown(requestId: string): void {
    if (!this.unshown.delete(requestId) || this.unshown.size > 0) return;
    this.options.eva.problems.report(unshownProblemKey, null);
  }

  private waiting(): PendingApproval[] {
    return this.options.eva.sessions.pendingApprovals();
  }

  private titleOf(sessionId: string): string {
    return this.options.eva.sessions.list().find((session) => session.id === sessionId)?.title ?? "another chat";
  }
}
