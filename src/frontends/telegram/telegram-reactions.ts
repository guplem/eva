/**
 * The "received" sign (#1383): a message that waits behind a running turn gets a 👀 reaction, so
 * the person knows that Eva has it. The sign is a nicety: a failure says nothing. A refusal of the
 * reaction itself, or three refusals in a row, turn it off until the bot starts again.
 */
import type { Logger } from "../../shared/logger.ts";
import { TelegramError, type TelegramApi } from "./telegram-api.ts";

/** One of the emoji that Telegram allows for a reaction (ReactionTypeEmoji). */
const receivedEmoji = "👀";
/** A deleted message refuses its reaction too, so only a run of refusals turns the sign off. */
const refusalsLimit = 3;

export class TelegramReactions {
  private readonly api: TelegramApi;
  private readonly logger: Logger | undefined;
  private off: boolean;
  /** The refusals since the last reaction that Telegram took. */
  private refusals: number;

  constructor(api: TelegramApi, logger?: Logger) {
    this.api = api;
    this.logger = logger;
    this.off = false;
    this.refusals = 0;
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
      .then(
        () => {
          this.refusals = 0;
        },
        (error: unknown) => {
          if (!(error instanceof TelegramError) || error.code < 400 || error.code >= 500 || error.code === 429) return;
          this.refusals += 1;
          if (!refusesReaction(error) && this.refusals < refusalsLimit) return;
          this.off = true;
          this.logger?.log("info", "Telegram refused a reaction; Eva stops marking received messages.", {
            reason: String(error),
          });
        },
      );
  }
}

/**
 * True when Telegram refused the reaction or the method, not one message. Telegram gives no
 * structured field for this, so the code and the description are the only signal.
 */
function refusesReaction(error: TelegramError): boolean {
  return error.code === 404 || error.code === 405 || /REACTION|method/i.test(error.description);
}
