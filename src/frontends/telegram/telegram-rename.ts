/** /rename, and the topic that follows the new title of its chat. */
import type { Eva } from "../../core/eva.ts";
import { keyOf } from "./telegram-messages.ts";
import { isTopicNotModified, type TelegramSender } from "./telegram-sender.ts";
import { isScheduleTopic, type BotState } from "./telegram-state.ts";

export interface TelegramRenameOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  /** The bot's state, with the chat of each topic. */
  readonly state: BotState;
  readonly saveState: () => void;
  /** An error for the chat, with the secrets removed. */
  readonly describeError: (error: unknown) => string;
  /** False for a chat that was deleted. */
  readonly sessionExists: (sessionId: string) => boolean;
}

export class TelegramRename {
  private readonly options: TelegramRenameOptions;

  constructor(options: TelegramRenameOptions) {
    this.options = options;
  }

  /** /rename: gives the chat of this place a new title. */
  async renameChat(chatId: number, topicId: number | null, words: readonly string[]): Promise<void> {
    const entry = this.options.state.topics[keyOf(chatId, topicId)];
    if (words.join("").length === 0) {
      await this.options.sender.send(chatId, topicId, "Use: /rename <title>");
      return;
    }
    if (entry === undefined || !this.options.sessionExists(entry.sessionId)) {
      await this.options.sender.send(chatId, topicId, "There is no chat here to rename yet. Send a message first.");
      return;
    }
    // The topic follows through the session_renamed event, as it does for a rename on the web.
    const { title } = this.options.eva.sessions.rename(entry.sessionId, words.join(" "));
    await this.options.sender.send(chatId, topicId, `The chat is now called ${title}.`);
  }

  /**
   * Gives the chat's topic its new title. A rename by the person reaches every chat topic, because
   * the name is the person's choice. A model's name is automatic, so lesson 125 limits it to the
   * topics that Eva opened. A schedule's topic holds every run of the schedule, so a rename of one
   * run keeps the schedule's name.
   */
  async renameTopic(
    chatId: number,
    topicId: number | null,
    title: string,
    { automatic, firstLine }: { readonly automatic: boolean; readonly firstLine: boolean },
  ): Promise<void> {
    if (topicId === null || isScheduleTopic(this.options.state, topicId)) return;
    const entry = this.options.state.topics[keyOf(chatId, topicId)];
    if (automatic && entry?.openedByEva !== true) return;
    // The first message must not replace a name that the topic already has, from Eva or from the person.
    if (firstLine && entry?.renamed === true) return;
    if (entry !== undefined && !entry.renamed) {
      entry.renamed = true;
      this.options.saveState();
    }
    try {
      await this.options.sender.callWithRetry("editForumTopic", {
        chat_id: chatId,
        message_thread_id: topicId,
        name: title,
      });
    } catch (error) {
      // The same title again is how the person retries a refused rename, so a topic with that name is fine.
      if (isTopicNotModified(error)) return;
      // The chat already says that the rename worked, so a topic that keeps its old name must say why.
      this.options.sender.logFailedCall("editForumTopic", error);
      await this.options.sender.send(
        chatId,
        topicId,
        `Telegram did not rename this topic: ${this.options.describeError(error)}`,
      );
    }
  }
}
