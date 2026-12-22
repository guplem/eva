/** Picks the handler of a pressed button. The first part of the button data names the kind of the button. */
import type { Eva } from "../../core/eva.ts";
import type { CalendarAnswer } from "../../core/things/thing-calendar.ts";
import { modelAliases, type ModelAlias } from "../../shared/engine-port.ts";
import { describeUpdate } from "../cli/client.ts";
import type { TelegramAlerts } from "./telegram-alerts.ts";
import type { TelegramApprovals } from "./telegram-approvals.ts";
import type { TelegramBackground } from "./telegram-background.ts";
import { removeButtonsOf } from "./telegram-cards.ts";
import type { TelegramChats } from "./telegram-chats.ts";
import type { TelegramCommands } from "./telegram-commands.ts";
import type { TelegramConflicts } from "./telegram-conflicts.ts";
import type { TelegramEvaWork } from "./telegram-eva-work.ts";
import type { TelegramFiles } from "./telegram-files.ts";
import { isHelpAction } from "./telegram-help.ts";
import type { TelegramInbox } from "./telegram-inbox.ts";
import { keyOf, topicOf, type ButtonPress } from "./telegram-messages.ts";
import type { TelegramNewChats } from "./telegram-new-chats.ts";
import type { TelegramPairedChat } from "./telegram-paired-chat.ts";
import type { TelegramProjects } from "./telegram-projects.ts";
import type { TelegramRemoteAccess } from "./telegram-remote-access.ts";
import { goneReplyText, type TelegramReplies } from "./telegram-replies.ts";
import type { TelegramRestart } from "./telegram-restart.ts";
import type { TelegramSender } from "./telegram-sender.ts";
import type { BotState } from "./telegram-state.ts";
import type { TelegramUpdates } from "./telegram-updates.ts";

const deviceExpiredText = "This request expired.";
const oldButtonText = "This button is too old. Send the command again.";

export interface TelegramPressesOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  /** The bot's state, with the chat of each topic. */
  readonly state: BotState;
  readonly paired: TelegramPairedChat;
  readonly inbox: TelegramInbox;
  readonly commands: TelegramCommands;
  readonly background: TelegramBackground;
  readonly approvals: TelegramApprovals;
  readonly replies: TelegramReplies;
  readonly newChats: TelegramNewChats;
  readonly chats: TelegramChats;
  readonly projects: TelegramProjects;
  readonly files: TelegramFiles;
  readonly evaWork: TelegramEvaWork;
  readonly conflicts: TelegramConflicts;
  readonly remoteAccess: TelegramRemoteAccess;
  readonly updates: TelegramUpdates;
  readonly alerts: TelegramAlerts;
  readonly restart: TelegramRestart;
  /** Tells the person that a suggested reply failed after the poll loop went on. */
  readonly failed: (query: ButtonPress, error: unknown) => Promise<void>;
}

export class TelegramPresses {
  private readonly options: TelegramPressesOptions;

  constructor(options: TelegramPressesOptions) {
    this.options = options;
  }

  /**
   * The kinds of buttons, and the file that builds each one:
   * - `a` Allow or Deny: `telegram-texts.ts`, and `telegram-approvals.ts` for the second question
   * - `c` a version of a note that conflicts: `telegram-conflicts.ts`
   * - `d` Delete a chat: `telegram-chats.ts`
   * - `f` a file that Eva offers: `telegram-files.ts`
   * - `h` a main action of /help: `telegram-help.ts`
   * - `j` a project: `telegram-projects.ts`
   * - `k` a deleted calendar event: `telegram-alerts.ts`
   * - `l` the login of a device: `telegram-approvals.ts`
   * - `m` the model of a chat: `telegram-new-chats.ts`
   * - `o` a chat of /chats: `telegram-chats.ts`
   * - `p` a suggested reply: `telegram-replies.ts`
   * - `q` an answer to a question of the model: `telegram-questions.ts`
   * - `r` Restart: `telegram-restart.ts`
   * - `s` Eva's work: `telegram-eva-work.ts`
   * - `t` a step of the Tailscale setup: `telegram-remote-access.ts`
   * - `u` an update: `telegram-updates.ts`
   * - `v` the vault: `telegram-alerts.ts`
   * - `w` Show them again: `telegram-approvals.ts`
   */
  async handle(query: ButtonPress): Promise<void> {
    const chatId = query.message?.chat.id;
    const isAllowed =
      chatId !== undefined &&
      chatId === this.options.paired.chat() &&
      this.options.paired.isAllowedSender(query.from?.id);
    // Telegram no longer gives the message (date 0), so the topic is unknown: an answer could reach the wrong chat.
    if (query.message?.date === 0) {
      await this.options.sender.quietCall("answerCallbackQuery", {
        callback_query_id: query.id,
        ...(isAllowed ? { text: oldButtonText } : {}),
      });
      return;
    }
    const [kind, first, second, third] = (query.data ?? "").split(":");
    // The answer to a calendar question: the id is all between the first and the last colon, and can hold a colon.
    const calendarAnswer = /^k:(.+):(apply|restore|complete|clear)$/u.exec(query.data ?? "");
    if (kind === "p" && first !== undefined) {
      await this.pressReply(query, isAllowed, first);
      return;
    }
    if (kind === "q" && first !== undefined) {
      if (isAllowed) await this.options.approvals.pressQuestion(query, first, second, third);
      else await this.options.sender.quietCall("answerCallbackQuery", { callback_query_id: query.id });
      return;
    }
    // A request card answers its press itself: the request can be closed, or the card older than the bot.
    if (kind === "a" && first !== undefined && isAllowed) {
      await this.options.approvals.press(query, first, second);
      return;
    }
    if (kind === "w" && first === "again" && isAllowed) {
      await this.options.approvals.showWaiting(query);
      return;
    }
    const isDeviceAnswer = kind === "l" && first !== undefined && (second === "allow" || second === "deny");
    // The device answer comes first, so the reply to the press can say that the request expired.
    const deviceAnswered = isAllowed && isDeviceAnswer ? this.options.eva.deviceLogins.answer(first, second) : null;
    const answerText = deviceAnswered === false ? deviceExpiredText : second === "allow" ? "Allowed" : "Denied";
    // A tap on New chat opens a topic that is easy to miss, so the tap gets a short sign.
    const newChat = isAllowed && kind === "h" && first === "new";
    await this.options.sender.quietCall("answerCallbackQuery", {
      callback_query_id: query.id,
      ...(isAllowed && isDeviceAnswer ? { text: answerText } : newChat ? { text: "Opening a new chat." } : {}),
    });
    if (!isAllowed) return;
    if (isDeviceAnswer) {
      await this.options.approvals.close(first, answerText);
    } else if (kind === "m" && first !== undefined && modelAliases.includes(second as ModelAlias)) {
      await this.options.newChats.chooseModel(chatId, topicOf(query.message), first, second as ModelAlias);
    } else if (kind === "d" && first !== undefined) {
      await this.options.chats.pressDelete(chatId, topicOf(query.message), first);
    } else if (kind === "j" && first !== undefined && second !== undefined) {
      const topicId = topicOf(query.message);
      this.options.background.inBackground(chatId, topicId, () =>
        this.options.projects.press(chatId, topicId, first, second),
      );
    } else if (kind === "o" && first !== undefined) {
      await this.options.chats.continueChat(chatId, topicOf(query.message), first);
    } else if (kind === "f" && first !== undefined) {
      await this.options.files.sendOffered(chatId, topicOf(query.message), first);
    } else if (kind === "s" && first !== undefined) {
      await this.options.evaWork.press(chatId, topicOf(query.message), query.message?.message_id, first, second);
    } else if (kind === "c" && first !== undefined && second !== undefined) {
      const topicId = topicOf(query.message);
      this.options.background.inBackground(chatId, topicId, () =>
        this.options.conflicts.pick(chatId, topicId, first, second),
      );
    } else if (kind === "t" && (first === "install" || first === "sign_in" || first === "serve")) {
      const topicId = topicOf(query.message);
      this.options.background.inBackground(chatId, topicId, () =>
        this.options.remoteAccess.run(chatId, topicId, first),
      );
    } else if (kind === "u" && (first === "next" || /^\d+\.\d+\.\d+$/.test(first ?? ""))) {
      const topicId = topicOf(query.message);
      // "next" is what the policy allows: a version, or the newest commit of a source checkout.
      const version = first === "next" ? undefined : first;
      if (second !== "go" && version !== undefined) await this.options.updates.show(chatId, topicId, version);
      else if (second === "go") {
        await removeButtonsOf(this.options.sender, query);
        this.options.background.runApart(
          chatId,
          topicId,
          version === undefined ? "Updating…" : `Updating to ${version}…`,
          async () => {
            const update = await this.options.eva.updates.updateNow(version);
            return update === null ? "This Eva cannot update herself." : describeUpdate(update);
          },
        );
      }
    } else if (kind === "h" && first !== undefined && isHelpAction(first)) {
      // The same handler as the typed command, in the topic of the button.
      await this.options.commands.handle(chatId, topicOf(query.message), first, [], "");
    } else if (kind === "v" && first === "upgrade") {
      await this.options.alerts.startVaultUpgrade(chatId);
    } else if (kind === "v" && first === "places") {
      this.options.alerts.createVaultPlaces(chatId, topicOf(query.message));
    } else if (kind === "k" && calendarAnswer !== null) {
      const [, thingId = "", text = "restore"] = calendarAnswer;
      this.options.alerts.answerCalendar(chatId, query, thingId, text as CalendarAnswer);
    } else if (kind === "r" && first === "now") {
      await removeButtonsOf(this.options.sender, query);
      await this.options.restart.press(chatId, topicOf(query.message));
    }
  }

  /** A suggested reply goes as a typed message of that topic, so it waits in line as one (#1128). */
  private async pressReply(query: ButtonPress, isAllowed: boolean, buttonId: string): Promise<void> {
    const message = query.message;
    const topicId = topicOf(message);
    const reply =
      isAllowed && message !== undefined
        ? this.options.replies.press(buttonId, {
            chatId: message.chat.id,
            topicId,
            sessionId: this.options.state.topics[keyOf(message.chat.id, topicId)]?.sessionId,
          })
        : null;
    await this.options.sender.quietCall("answerCallbackQuery", {
      callback_query_id: query.id,
      ...(isAllowed && reply === null ? { text: goneReplyText } : {}),
    });
    if (reply === null || message === undefined) return;
    const chatId = message.chat.id;
    // As a typed text: in line behind a slow message of the topic, such as a voice note, and with its checks.
    await this.options.inbox.runInLine(
      chatId,
      topicId,
      async () => {
        // The edit follows the send, so the topic never claims a reply that Eva refused.
        const sent = await this.options.inbox.deliverText(chatId, topicId, reply.text, "");
        const messageId = reply.messageId ?? message.message_id;
        if (messageId !== undefined) await this.options.replies.showChosen(chatId, messageId, reply.text, sent);
      },
      (error) => this.options.failed(query, error),
    );
  }
}
