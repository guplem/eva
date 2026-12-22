/** The sign that Eva works in a chat: the live preview (`telegram-drafts.ts`), or "typing" where it cannot show. */
import type { Eva } from "../../core/eva.ts";
import type { TelegramApi } from "./telegram-api.ts";
import type { TelegramDrafts } from "./telegram-drafts.ts";
import { threadOf } from "./telegram-messages.ts";

export interface TelegramTypingOptions {
  readonly api: TelegramApi;
  readonly eva: Eva;
  readonly drafts: TelegramDrafts;
  /** True once the bot stopped. */
  readonly stopped: () => boolean;
  /** Telegram shows "typing" for a few seconds only, so it goes again after this time. */
  readonly intervalMs: number;
}

export class TelegramTyping {
  private readonly options: TelegramTypingOptions;
  private readonly typingTimers: Map<string, ReturnType<typeof setInterval>>;
  /** Where each running turn shows "typing", so it comes back after a pause for a request. */
  private readonly typingPlaces: Map<
    string,
    { readonly chatId: number; readonly topicId: number | null; readonly typingOnly: boolean }
  >;

  constructor(options: TelegramTypingOptions) {
    this.options = options;
    this.typingTimers = new Map();
    this.typingPlaces = new Map();
  }

  /**
   * Shows that Eva works: the live preview in a private chat, else "typing". A run of Eva's work shows
   * "typing" only: it can end quiet, with no message that would remove a draft.
   */
  start(chatId: number, topicId: number | null, sessionId: string, typingOnly = false): void {
    // stop() cleared every timer, and a new one would never end.
    if (this.options.stopped()) return;
    const only = typingOnly || this.typingPlaces.get(sessionId)?.typingOnly === true;
    this.typingPlaces.set(sessionId, { chatId, topicId, typingOnly: only });
    // While a request or a question waits, Eva waits for the person: "typing" would say she works.
    if (this.typingTimers.has(sessionId) || this.waitsForPerson(sessionId)) return;
    // A draft shows that Eva works by itself, so the chat gets no "typing" next to it.
    if (!only && this.options.drafts.start(sessionId, chatId, topicId)) return;
    const typing = (): void => {
      void this.options.api
        .call("sendChatAction", { chat_id: chatId, action: "typing", ...threadOf(topicId) })
        .catch(() => undefined);
    };
    typing();
    this.typingTimers.set(sessionId, setInterval(typing, this.options.intervalMs));
  }

  stop(sessionId: string): void {
    this.pause(sessionId);
    this.options.drafts.end(sessionId);
    this.typingPlaces.delete(sessionId);
  }

  pause(sessionId: string): void {
    this.options.drafts.pause(sessionId);
    const timer = this.typingTimers.get(sessionId);
    if (timer !== undefined) clearInterval(timer);
    this.typingTimers.delete(sessionId);
  }

  /** After the last answer to a request, "typing" comes back while the turn goes on. */
  resume(sessionId: string): void {
    const place = this.typingPlaces.get(sessionId);
    if (place !== undefined) this.start(place.chatId, place.topicId, sessionId, place.typingOnly);
  }

  /**
   * Telegram refused the live preview of this turn, so the turn shows "typing". A new draft in this
   * turn would be refused again, each second. stop() clears the mark at the turn end, so the next
   * turn tries a draft again.
   */
  fallBack(sessionId: string): void {
    const place = this.typingPlaces.get(sessionId);
    if (place !== undefined) this.typingPlaces.set(sessionId, { ...place, typingOnly: true });
    this.resume(sessionId);
  }

  /** Ends every "typing", when the bot stops. */
  stopAll(): void {
    for (const timer of this.typingTimers.values()) clearInterval(timer);
    this.typingTimers.clear();
  }

  private waitsForPerson(sessionId: string): boolean {
    return this.options.eva.sessions.pendingApprovals().some((pending) => pending.sessionId === sessionId);
  }
}
