/** The order of the messages that the bot sends for each chat. */
import type { TelegramSender } from "./telegram-sender.ts";

export class TelegramOutbox {
  private readonly sender: TelegramSender;
  /** The sends of each chat, in event order: `onEvent` runs unawaited, so a later block could overtake an earlier one. */
  private readonly outbox: Map<string, Promise<void>>;

  constructor(sender: TelegramSender) {
    this.sender = sender;
    this.outbox = new Map();
  }

  /** Runs a send after every earlier send of the same chat. A failed send never blocks the next one. */
  inOrder(sessionId: string, send: () => Promise<void>): Promise<void> {
    const next = (this.outbox.get(sessionId) ?? Promise.resolve()).then(send).catch((error: unknown) => {
      this.sender.logFailedCall("send", error);
    });
    this.outbox.set(sessionId, next);
    return next.then(() => {
      if (this.outbox.get(sessionId) === next) this.outbox.delete(sessionId);
    });
  }
}
