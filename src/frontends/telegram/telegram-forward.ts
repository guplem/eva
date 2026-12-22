/**
 * Sends the person's words to the chat of a place, and starts that chat when there is none yet. It
 * also keeps the words of `/new <words>`, which go first.
 */
import type { Eva } from "../../core/eva.ts";
import { keyOf } from "./telegram-messages.ts";
import type { TelegramSender } from "./telegram-sender.ts";
import type { BotState } from "./telegram-state.ts";
import { closedChatText } from "./telegram-texts.ts";
import type { TelegramTyping } from "./telegram-typing.ts";

export interface TelegramForwarderOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  /** The bot's state, with the chat of each topic. */
  readonly state: BotState;
  readonly saveState: () => void;
  readonly typing: TelegramTyping;
  /** An error for the chat, with the secrets removed. */
  readonly describeError: (error: unknown) => string;
  /** False for a chat that was deleted. */
  readonly sessionExists: (sessionId: string) => boolean;
}

export class TelegramForwarder {
  private readonly options: TelegramForwarderOptions;
  /** The words of a `/new <words>` by chat, until the model is picked. Lost at a restart, as the picker press would be. */
  private readonly firstMessages: Map<string, string>;

  constructor(options: TelegramForwarderOptions) {
    this.options = options;
    this.firstMessages = new Map();
  }

  async forward(chatId: number, topicId: number | null, text: string): Promise<boolean> {
    const key = keyOf(chatId, topicId);
    let entry = this.options.state.topics[key];
    if (entry === undefined || !this.options.sessionExists(entry.sessionId)) {
      const session = this.options.eva.chats.createAssistant({
        source: "telegram",
        ...(topicId === null ? {} : { telegramTopicId: topicId }),
      });
      entry = { sessionId: session.id, openedByEva: false, renamed: true };
      this.options.state.topics[key] = entry;
      this.options.saveState();
    }
    // Eva reused the clone of a closed chat (issue 521): the core refuses the message, so the phone hears why.
    if (this.options.eva.sessions.get(entry.sessionId).closed) {
      await this.options.sender.send(chatId, topicId, closedChatText);
      return false;
    }
    // A gone or refused file stops the message, and the phone hears why (#706).
    try {
      this.options.eva.chats.checkMessage(entry.sessionId, text);
    } catch (error) {
      await this.options.sender.send(chatId, topicId, `The message was not sent: ${this.options.describeError(error)}`);
      return false;
    }
    // Work that waited in the inbox at a stop still goes to the core: its update is confirmed, so
    // nothing would bring it back. The core runs the turn, and the next bot shows its answer.
    // TelegramTyping.start() starts nothing after a stop.
    this.options.typing.start(chatId, topicId, entry.sessionId);
    // A message before the model pick: the words of `/new <words>` still come first.
    const first = this.firstMessages.get(entry.sessionId);
    this.firstMessages.delete(entry.sessionId);
    if (first !== undefined) void this.options.eva.sessions.send(entry.sessionId, first, "telegram");
    void this.options.eva.sessions.send(entry.sessionId, text, "telegram");
    return true;
  }

  /** Keeps the words of a `/new <words>` until the model is picked. */
  keepFirstMessage(sessionId: string, text: string): void {
    this.firstMessages.set(sessionId, text);
  }

  forgetFirstMessage(sessionId: string): void {
    this.firstMessages.delete(sessionId);
  }

  /** The words of a `/new <words>`, once the model is picked. */
  async sendFirstMessage(chatId: number, topicId: number | null, sessionId: string): Promise<void> {
    const text = this.firstMessages.get(sessionId);
    if (text === undefined) return;
    this.firstMessages.delete(sessionId);
    await this.forward(chatId, topicId, text);
  }
}
