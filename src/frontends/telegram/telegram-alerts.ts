/** Eva's alerts in the paired chat, and the work of the buttons under them. */
import type { Alert } from "../../core/alerts/alert-center.ts";
import type { Eva } from "../../core/eva.ts";
import {
  calendarQuestionPrefix as thingCalendarPrefix,
  type CalendarAnswer,
} from "../../core/things/thing-calendar.ts";
import { vaultUpgradeRequest } from "../../core/vault/upgrade-request.ts";
import { describeVaultPlaces } from "../../shared/vault-places.ts";
import type { TelegramBackground } from "./telegram-background.ts";
import { removeButtonsOf } from "./telegram-cards.ts";
import type { TelegramForwarder } from "./telegram-forward.ts";
import { topicOf, type ButtonPress } from "./telegram-messages.ts";
import type { TelegramNewChats } from "./telegram-new-chats.ts";
import type { TelegramSender } from "./telegram-sender.ts";

/** What Eva writes while she runs each answer to the question about a deleted calendar event (#1438). */
const calendarAnswerWork: Readonly<Record<CalendarAnswer, string>> = {
  restore: "Creating the event again…",
  complete: "Completing the Thing…",
  clear: "Clearing the times of the Thing…",
  apply: "Applying the change…",
};

export interface TelegramAlertsOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  readonly background: TelegramBackground;
  readonly newChats: TelegramNewChats;
  readonly forwarder: TelegramForwarder;
  /** The paired chat, or null before the pairing. */
  readonly pairedChat: () => number | null;
}

export class TelegramAlerts {
  private readonly options: TelegramAlertsOptions;
  /** The chat of the last vault upgrade, and whether one opens now: one upgrade runs at a time. */
  private upgradeSessionId: string | null;
  private upgradeStarting: boolean;

  constructor(options: TelegramAlertsOptions) {
    this.options = options;
    this.upgradeSessionId = null;
    this.upgradeStarting = false;
  }

  /** Sends an alert to the main chat; before pairing, there is no chat to send it to. */
  async send(alert: Alert): Promise<void> {
    const pairedChat = this.options.pairedChat();
    if (pairedChat === null) return;
    if (alert.key === "vault_structure") {
      // The news carries the action (#773). Only the button starts it: a reply such as "not now"
      // goes to the main chat as a message.
      await this.options.sender.send(pairedChat, null, alert.message, {
        inline_keyboard: [[{ text: "Update the vault", callback_data: "v:upgrade" }]],
      });
      return;
    }
    if (alert.key === "vault_places" && alert.level !== "resolved") {
      // The phone fixes the vault with one tap: no terminal (#1183).
      await this.options.sender.send(pairedChat, null, `Problem: ${alert.message}`, {
        inline_keyboard: [[{ text: "Create them", callback_data: "v:places" }]],
      });
      return;
    }
    const thingId = alert.key.startsWith(thingCalendarPrefix) ? alert.key.slice(thingCalendarPrefix.length) : null;
    // Telegram keeps at most 64 bytes of a button's data. A longer id gets its answers on the web page.
    if (thingId !== null && alert.level !== "resolved" && Buffer.byteLength(`k:${thingId}:complete`) <= 64) {
      await this.options.sender.send(pairedChat, null, alert.message, {
        inline_keyboard: [
          [
            { text: "Create it again", callback_data: `k:${thingId}:restore` },
            { text: "Complete the Thing", callback_data: `k:${thingId}:complete` },
          ],
          [{ text: "Clear its start and finish", callback_data: `k:${thingId}:clear` }],
        ],
      });
      return;
    }
    await this.options.sender.send(
      pairedChat,
      null,
      alert.level === "news"
        ? alert.message
        : `${alert.level === "resolved" ? "Resolved" : "Problem"}: ${alert.message}`,
    );
  }

  /**
   * The person archived a chat until now (#1521): the main chat says that it is back in the list. `branchId` names the
   * one branch of the chat that came back (#1589), or null for the whole chat.
   */
  async sendReminder(sessionId: string, branchId: string | null): Promise<void> {
    const pairedChat = this.options.pairedChat();
    if (pairedChat === null) return;
    const { sessions } = this.options.eva;
    const { title } = sessions.get(sessionId);
    await this.options.sender.send(
      pairedChat,
      null,
      `Reminder: ${branchId === null ? "the chat" : "a branch of the chat"} "${title}" is back in your list.`,
      {
        inline_keyboard: [
          [{ text: "Open the chat here", callback_data: `o:${branchId ?? sessions.openBranchOf(sessionId).id}` }],
        ],
      },
    );
  }

  /**
   * The vault structure news: a new chat that runs the vault-upgrade skill (#773). A plain request,
   * as the web app sends: Eva routes no slash command into a chat.
   */
  async startVaultUpgrade(chatId: number): Promise<void> {
    // Two upgrade chats on one vault would change the same notes at once.
    const running = this.upgradeSessionId;
    if (this.upgradeStarting || (running !== null && this.options.eva.sessions.isActive(running))) {
      await this.options.sender.send(chatId, null, "The upgrade already runs.");
      return;
    }
    this.upgradeStarting = true;
    try {
      const opened = await this.options.newChats.openTopicChat(chatId, null, "Press Update the vault again");
      if (opened === null) return;
      this.upgradeSessionId = opened.sessionId;
      await this.options.forwarder.forward(chatId, opened.topicId, vaultUpgradeRequest);
    } finally {
      this.upgradeStarting = false;
    }
  }

  /** The button of the vault places: Eva creates what the vault misses (#1183). */
  createVaultPlaces(chatId: number, topicId: number | null): void {
    this.options.background.runApart(chatId, topicId, "Creating the places…", async () =>
      describeVaultPlaces(await this.options.eva.vaultPlaces.create()),
    );
  }

  /** A button of the question about a deleted calendar event (#1438). */
  answerCalendar(chatId: number, query: ButtonPress, thingId: string, answer: CalendarAnswer): void {
    this.options.background.runApart(chatId, topicOf(query.message), calendarAnswerWork[answer], async () => {
      await this.options.eva.thingCalendar.answer(thingId, answer);
      // Only after the answer: an answer that must wait for a turn keeps its buttons for a second tap.
      await removeButtonsOf(this.options.sender, query);
      return "Done.";
    });
  }
}
