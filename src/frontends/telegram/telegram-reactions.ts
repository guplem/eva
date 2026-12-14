/**
 * The "received" sign (#1383): a message that waits behind a running turn gets a 👀 reaction, so
 * the person knows that Eva has it. The sign is a nicety: a failure says nothing, and a refusal
 * turns it off until the bot starts again.
 */
import type { Logger } from "../../shared/logger.ts";
import { TelegramError, type TelegramApi } from "./telegram-api.ts";

/** One of the emoji that Telegram allows for a reaction (ReactionTypeEmoji). */
const receivedEmoji = "👀";

export class TelegramReactions {
  private readonly api: TelegramApi;
  private readonly logger: Logger | undefined;
  private off: boolean;

  constructor(api: TelegramApi, logger?: Logger) {
    this.api = api;
    this.logger = logger;
    this.off = false;
  }

  /** Reacts apart from every other call: the message goes to Eva whatever Telegram answers. */
  received(chatId: number, messageId: number): void {
    if (this.off) return;
    void this.api
      .call("setMessageReaction", {
        chat_id: chatId,
        message_id: messageId,
        reaction: [{ type: "emoji", emoji: receivedEmoji }],
      })
      .catch((error: unknown) => {
        if (!(error instanceof TelegramError) || error.code < 400 || error.code >= 500 || error.code === 429) return;
        this.off = true;
        this.logger?.log("info", "Telegram refused a reaction; Eva stops marking received messages.", {
          reason: String(error),
        });
      });
  }
}
