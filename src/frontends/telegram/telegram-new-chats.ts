/** /new: a new chat in a topic of its own, and the buttons that pick its model. */
import type { Eva } from "../../core/eva.ts";
import { modelAliases, modelTierName, type ModelAlias } from "../../shared/engine-port.ts";
import { isEvaError } from "../../shared/errors.ts";
import { topicName } from "./telegram-chats.ts";
import type { TelegramForwarder } from "./telegram-forward.ts";
import { keyOf } from "./telegram-messages.ts";
import { noRepeatPolicy, type TelegramSender } from "./telegram-sender.ts";
import type { BotState } from "./telegram-state.ts";
import { closedChatText, noTopicRightsText, topicNotOpenedText, topicRefusalOf } from "./telegram-texts.ts";

export interface TelegramNewChatsOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  /** The bot's state, with the chat of each topic. */
  readonly state: BotState;
  readonly saveState: () => void;
  readonly forwarder: TelegramForwarder;
  /** An error for the chat, with the secrets removed. */
  readonly describeError: (error: unknown) => string;
  /** The bot's own name without "@", or null while Telegram has not given it: a topic link in a private chat needs it. */
  readonly username: () => string | null;
}

export class TelegramNewChats {
  private readonly options: TelegramNewChatsOptions;

  constructor(options: TelegramNewChatsOptions) {
    this.options = options;
  }

  /**
   * /new: a topic with its own chat, and the model picker first (lessons 41, 61). The words after
   * the command wait for the pick, so the first turn already runs on the chosen model.
   */
  async openChat(chatId: number, fromTopicId: number | null, firstMessage: string): Promise<void> {
    const opened = await this.openTopicChat(chatId, fromTopicId, "Send /new again");
    if (opened === null) return;
    // The person typed /new in another place, and must learn where the new chat went: a new topic
    // is easy to miss.
    if (opened.topicId !== null)
      await this.options.sender.send(
        chatId,
        fromTopicId,
        `The new chat is in ${topicName(chatId, opened.topicId, "New chat", this.options.username())}.`,
      );
    if (firstMessage.length > 0) this.options.forwarder.keepFirstMessage(opened.sessionId, firstMessage);
    const question =
      firstMessage.length > 0
        ? "Which model for this chat? Your message goes once you pick one."
        : "Which model for this chat?";
    await this.options.sender.send(chatId, opened.topicId, question, {
      inline_keyboard: [
        modelAliases.map((model) => ({
          text: modelTierName(model),
          callback_data: `m:${opened.sessionId}:${model}`,
        })),
      ],
    });
  }

  /** A new topic with a new Assistant chat, or the main chat when the group has no topics. Null when it could not open. */
  async openTopicChat(
    chatId: number,
    fromTopicId: number | null,
    retry: string,
  ): Promise<{ readonly topicId: number | null; readonly sessionId: string } | null> {
    let topicId: number | null = null;
    try {
      const topic = await this.options.sender.createTopic(chatId, "New chat", "assistant", noRepeatPolicy);
      topicId = topic.message_thread_id;
    } catch (error) {
      // Only a chat with no topics resets the main chat (lesson 61); any other refusal keeps it.
      const refusal = topicRefusalOf(error, chatId);
      if (refusal !== "no_topics") {
        await this.options.sender.send(
          chatId,
          fromTopicId,
          refusal === "no_rights" ? noTopicRightsText : topicNotOpenedText(this.options.describeError(error), retry),
        );
        return null;
      }
      const current = this.options.state.topics[keyOf(chatId, null)];
      if (current !== undefined && this.options.eva.sessions.isActive(current.sessionId)) {
        // Never reset a chat while its turn runs (lesson 49).
        await this.options.sender.send(chatId, null, `Eva is still working in this chat. ${retry} when she finishes.`);
        return null;
      }
      await this.options.sender.send(
        chatId,
        null,
        "Topics are not available in this chat, so the new chat continues here. The earlier history of this chat is set aside.",
      );
    }
    const session = this.options.eva.createAssistantSession({
      source: "telegram",
      ...(topicId === null ? {} : { telegramTopicId: topicId }),
    });
    // A new picker in the main chat replaces the old one, whose words can no longer go.
    const replaced = this.options.state.topics[keyOf(chatId, topicId)];
    if (replaced !== undefined) this.options.forwarder.forgetFirstMessage(replaced.sessionId);
    this.options.state.topics[keyOf(chatId, topicId)] = {
      sessionId: session.id,
      openedByEva: topicId !== null,
      renamed: false,
    };
    this.options.saveState();
    return { topicId, sessionId: session.id };
  }

  /**
   * A button of the /new picker. The picker stays in the topic, so a later press changes the model
   * of a started chat (issue 545). That loses the cache (lesson 41), so the phone hears the cost.
   */
  async chooseModel(chatId: number, topicId: number | null, sessionId: string, model: ModelAlias): Promise<void> {
    // A /new without topics sets the main chat's earlier chat aside, but its picker stays on screen.
    const current = this.options.state.topics[keyOf(chatId, topicId)];
    if (current !== undefined && current.sessionId !== sessionId) {
      await this.options.sender.send(chatId, topicId, "This button belongs to an earlier chat, so the model stays.");
      return;
    }
    try {
      const before = this.options.eva.sessions.get(sessionId);
      // A closed chat takes no next turn, so a new model would never answer.
      if (before.closed) {
        await this.options.sender.send(chatId, topicId, closedChatText);
        return;
      }
      if (before.modelAlias === model) {
        // A new chat hears nothing, as for any first choice.
        if (before.turns.length === 0) {
          await this.options.forwarder.sendFirstMessage(chatId, topicId, sessionId);
          return;
        }
        await this.options.sender.send(chatId, topicId, `This chat already uses ${modelTierName(model)}.`);
        return;
      }
      const session = this.options.eva.sessions.setModel(sessionId, model);
      if (session.turns.length === 0) {
        await this.options.forwarder.sendFirstMessage(chatId, topicId, sessionId);
        return;
      }
      await this.options.sender.send(
        chatId,
        topicId,
        `The next answer uses ${modelTierName(model)}. It reads the whole chat again, so it is slower and costs more.`,
      );
    } catch (error) {
      if (isEvaError(error, "session_not_found")) {
        await this.options.sender.send(chatId, topicId, "This chat no longer exists, so the model stays.");
        return;
      }
      if (!isEvaError(error, "session_busy")) throw error;
      await this.options.sender.send(
        chatId,
        topicId,
        "Eva is still working in this chat. Change the model when she finishes.",
      );
    }
  }
}
