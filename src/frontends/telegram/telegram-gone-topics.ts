/**
 * A topic that the person deleted or closed in the Telegram app. Telegram refuses each send to
 * it, so its chat moves to the main chat, and the main chat names the chat once.
 */
import { keyOf } from "./telegram-messages.ts";
import type { BotState } from "./telegram-state.ts";

export interface GoneTopicsOptions {
  readonly state: BotState;
  readonly saveState: () => void;
  readonly isBusy: (sessionId: string) => boolean;
  /** The chat's title, or null when the chat no longer exists. */
  readonly titleOf: (sessionId: string) => string | null;
}

export class GoneTopics {
  private readonly options: GoneTopicsOptions;
  /** The topics already named in the main chat, so a burst of sends says it once. */
  private readonly told = new Set<string>();

  constructor(options: GoneTopicsOptions) {
    this.options = options;
  }

  /** Forgets the topic. Returns the line for the main chat, or null when the person knows already. */
  forget(chatId: number, topicId: number): string | null {
    const { state } = this.options;
    const key = keyOf(chatId, topicId);
    const entry = state.topics[key];
    let schedule = false;
    // The next firing of the schedule opens a new topic (lesson 70).
    for (const [scheduleId, scheduleTopic] of Object.entries(state.scheduleTopics)) {
      if (scheduleTopic !== topicId) continue;
      Reflect.deleteProperty(state.scheduleTopics, scheduleId);
      schedule = true;
    }
    const main = state.topics[keyOf(chatId, null)];
    if (entry !== undefined && schedule) {
      // A schedule's run stays out of the main chat: the next firing opens a new topic.
      Reflect.deleteProperty(state.topics, key);
    } else if (entry !== undefined && !(main !== undefined && this.options.isBusy(main.sessionId))) {
      // The chat goes on in the main chat, as a chat that /chats picks there does.
      Reflect.deleteProperty(state.topics, key);
      state.topics[keyOf(chatId, null)] = { sessionId: entry.sessionId, openedByEva: false, renamed: true };
    }
    // Else the main chat runs a turn, which keeps it (lesson 49). The chat then keeps its gone
    // topic, and each of its sends falls back to the main chat.
    this.options.saveState();
    if (this.told.has(key)) return null;
    this.told.add(key);
    const title = entry === undefined ? null : this.options.titleOf(entry.sessionId);
    return title === null
      ? "A topic of this chat is gone, so its messages come here."
      : `The topic of “${title}” is gone, so its messages come here.`;
  }
}
