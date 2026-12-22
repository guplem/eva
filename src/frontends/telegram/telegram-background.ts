/** Work of a command or a button that runs apart from the poll loop, so a slow one never holds the next update. */
import type { TelegramSender } from "./telegram-sender.ts";

export interface TelegramBackgroundOptions {
  readonly sender: TelegramSender;
  /** An error for the chat, with the secrets removed. */
  readonly describeError: (error: unknown) => string;
}

export class TelegramBackground {
  private readonly options: TelegramBackgroundOptions;

  constructor(options: TelegramBackgroundOptions) {
    this.options = options;
  }

  /**
   * Runs a slow command (a git sync, an update) outside the poll loop, so /stop and the buttons
   * still answer while it runs. It sends a first line at once, then the result.
   */
  runApart(chatId: number, topicId: number | null, firstLine: string, work: () => Promise<string>): void {
    this.inBackground(chatId, topicId, async () => {
      await this.options.sender.send(chatId, topicId, firstLine);
      await this.options.sender.send(chatId, topicId, await work());
    });
  }

  inBackground(chatId: number, topicId: number | null, work: () => Promise<void>): void {
    void (async (): Promise<void> => {
      try {
        await work();
      } catch (error) {
        await this.options.sender.send(chatId, topicId, `The command failed: ${this.options.describeError(error)}`);
      }
    })();
  }
}
