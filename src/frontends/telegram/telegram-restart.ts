/** /restart and its button. */
import type { Eva } from "../../core/eva.ts";
import { button } from "./telegram-buttons.ts";
import type { TelegramSender } from "./telegram-sender.ts";

export interface TelegramRestartOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
}

export class TelegramRestart {
  private readonly options: TelegramRestartOptions;
  /** True once a restart was asked for, so a second tap restarts nothing more. */
  private restarting: boolean;

  constructor(options: TelegramRestartOptions) {
    this.options = options;
    this.restarting = false;
  }

  /** /restart: asks first, and says how many chats it stops. */
  async ask(chatId: number, topicId: number | null): Promise<void> {
    const running = this.options.eva.status().busySessionIds.length;
    const warning =
      running === 0
        ? ""
        : `${String(running)} ${running === 1 ? "chat is" : "chats are"} running. A restart stops ${running === 1 ? "it" : "them"}. `;
    await this.options.sender.send(chatId, topicId, `${warning}Restart Eva now?`, {
      inline_keyboard: [[button("Restart", "r:now", "danger")]],
    });
  }

  /** The Restart button. */
  async press(chatId: number, topicId: number | null): Promise<void> {
    if (this.restarting) {
      await this.options.sender.send(chatId, topicId, "Eva restarts already.");
      return;
    }
    await this.options.sender.send(chatId, topicId, "Restarting… Eva answers again in a moment.");
    this.restart();
  }

  isRestarting(): boolean {
    return this.restarting;
  }

  restart(): void {
    this.restarting = true;
    this.options.eva.restart();
  }
}
