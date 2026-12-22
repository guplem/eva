/** /stop, and the Stop button of a live preview: they stop the turn of a chat, and say so in its topic. */
import type { Eva } from "../../core/eva.ts";
import type { TelegramDrafts } from "./telegram-drafts.ts";
import type { TelegramEvaWork } from "./telegram-eva-work.ts";
import { keyOf, type TelegramUpdate } from "./telegram-messages.ts";
import type { TelegramSender } from "./telegram-sender.ts";
import type { BotState } from "./telegram-state.ts";

export interface TelegramStopOptions {
  readonly eva: Eva;
  readonly sender: TelegramSender;
  /** The bot's state, with the chat of each topic. */
  readonly state: BotState;
  readonly drafts: TelegramDrafts;
  readonly evaWork: TelegramEvaWork;
  /** The paired chat, or null before the pairing. */
  readonly pairedChat: () => number | null;
}

export class TelegramStop {
  private readonly options: TelegramStopOptions;
  /** The chats that /stop stopped, so their failed turn says "Stopped." instead of a failure. */
  private readonly stoppedSessions: Set<string>;

  constructor(options: TelegramStopOptions) {
    this.options = options;
    this.stoppedSessions = new Set();
  }

  /**
   * /stop: the place's own chat first, then a run of Eva's work, which binds to its topic only at its
   * end (#687). As on the web, a message that waits behind the turn still runs, so the phone hears it.
   */
  async stopWork(chatId: number, topicId: number | null): Promise<void> {
    const own = this.options.state.topics[keyOf(chatId, topicId)]?.sessionId ?? null;
    for (const sessionId of [own, this.options.evaWork.runningIn(chatId, topicId)]) {
      if (sessionId !== null && (await this.stopSession(chatId, topicId, sessionId))) return;
    }
    await this.options.sender.send(chatId, topicId, "Eva is not working in this chat.");
  }

  /**
   * The Stop button of a live preview stops the turn of its draft, as /stop does. Eva issued the
   * draft id, so it names the turn, even in a topic where another chat runs. A draft of an ended
   * turn stops nothing.
   */
  async stopTapped(stopped: NonNullable<TelegramUpdate["stopped_message_generation"]>): Promise<void> {
    const chatId = stopped.chat.id;
    if (chatId !== this.options.pairedChat()) return;
    const tapped = this.options.drafts.sessionOfStop(chatId, stopped.draft_id);
    if (tapped === null) return;
    // Telegram shows no more drafts after the tap.
    this.options.drafts.end(tapped.sessionId);
    await this.stopSession(chatId, tapped.topicId, tapped.sessionId);
  }

  /** Stops one running chat and says so in its topic. False when it was not running. */
  private async stopSession(chatId: number, topicId: number | null, sessionId: string): Promise<boolean> {
    const waiting = this.options.eva.sessions.waitingMessages(sessionId);
    if (!this.options.eva.sessions.stop(sessionId)) return false;
    if (this.options.state.topics[keyOf(chatId, topicId)]?.sessionId === sessionId) this.stoppedSessions.add(sessionId);
    await this.options.sender.send(chatId, topicId, `Stopping.${waitingText(waiting)}`);
    return true;
  }

  /** True when /stop ended the turn of this chat. It forgets the stop, so the next turn starts clean. */
  takeStopped(sessionId: string): boolean {
    return this.stoppedSessions.delete(sessionId);
  }
}

/** The line after "Stopping." when messages wait behind the stopped turn: they run next, together. */
function waitingText(waiting: number): string {
  if (waiting === 0) return "";
  const what = waiting === 1 ? "1 message waits" : `${String(waiting)} messages wait`;
  return ` ${what}, and Eva works on ${waiting === 1 ? "it" : "them"} next. Send /stop again to stop that too.`;
}
