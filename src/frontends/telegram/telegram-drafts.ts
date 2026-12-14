/**
 * The live preview of an answer in a private chat (#1383). Telegram shows a draft for about 30
 * seconds, and the bot's next message replaces it. So the draft is only a preview: the finished
 * blocks still go as messages, in the bot's order. A draft never waits in that order, and a
 * refused draft turns the preview off for its chat, so the chat shows "typing" again.
 */
import type { SessionEvent } from "../../shared/events.ts";
import type { Clock } from "../../shared/clock.ts";
import type { Logger } from "../../shared/logger.ts";
import { TelegramError, type TelegramApi } from "./telegram-api.ts";
import { telegramMessageLimit, toTelegramParts } from "./telegram-format.ts";
import { threadOf } from "./telegram-messages.ts";
import { extractFileMarkers } from "../../shared/file-markers.ts";

/** Telegram asks for at most one message per second in a chat, so a chat gets one draft call per second. */
const defaultIntervalMs = 1_000;
/** A draft lasts about 30 seconds, and a sent message removes it. A refresh brings it back soon. */
const defaultRefreshMs = 4_000;
/** The longest wait for a draft call before a message that must come after it. */
const settleLimitMs = 1_500;
/** Telegram's draft_id is a 32-bit integer that must not be 0. */
const draftIdRange = 2_000_000_000;

export interface TelegramDraftsOptions {
  readonly api: TelegramApi;
  readonly clock: Clock;
  /** The wait between two calls of a chat. It must return at once after the bot stops. */
  readonly sleep: (ms: number) => Promise<void>;
  /** False when the person turned the preview off (`telegram.classicMessages`). */
  readonly enabled: () => boolean;
  /** Telegram refused a draft: the turn shows "typing" instead. */
  readonly fallBack: (sessionId: string) => void;
  readonly logger?: Logger;
  readonly intervalMs?: number;
  readonly refreshMs?: number;
}

/** What a running turn shows. */
interface Draft {
  readonly sessionId: string;
  readonly chatId: number;
  readonly topicId: number | null;
  /** A scheduled run may end quiet, so its preview never shows text. */
  readonly thinkingOnly: boolean;
  draftId: number;
  /** The Markdown of the block so far. Empty shows "Thinking…". */
  text: string;
  /** The text changed since the last call. */
  dirty: boolean;
  /** A request waits for the person: the card must be what the chat shows. */
  paused: boolean;
  /** In clock milliseconds; 0 before the first call. */
  lastSentAt: number;
}

/** The state of one chat: its calls go one at a time. */
interface ChatState {
  looping: boolean;
  /** After a 429, no call before this time, in clock milliseconds. */
  holdUntil: number;
  /** Telegram refused the HTML of a draft once, so the drafts of this chat go as plain text. */
  plain: boolean;
}

export class TelegramDrafts {
  private readonly options: TelegramDraftsOptions;
  private readonly drafts: Map<string, Draft>;
  private readonly chats: Map<number, ChatState>;
  /** The chats where Telegram refused a draft. They show "typing" until the bot starts again. */
  private readonly refused: Set<number>;
  /** The draft ids of each running turn, for a Stop tap. */
  private readonly draftIds: Map<number, string>;
  /** The draft call that runs for each turn, so a message can wait for it. */
  private readonly inFlight: Map<string, Promise<void>>;
  private nextDraftId: number;
  private stopped: boolean;
  private logged: boolean;

  constructor(options: TelegramDraftsOptions) {
    this.options = options;
    this.drafts = new Map();
    this.chats = new Map();
    this.refused = new Set();
    this.draftIds = new Map();
    this.inFlight = new Map();
    // Ids from an earlier run of the bot may still sit on a Stop button, so each run starts elsewhere.
    this.nextDraftId = (Math.floor(options.clock.now().getTime() / 1_000) % (draftIdRange / 1_000)) * 1_000 + 1;
    this.stopped = false;
    this.logged = false;
  }

  /**
   * Shows the preview of a turn. False when the chat cannot have one: a group, the setting, or a
   * refusal. Then the bot shows "typing". A second start of a running turn changes nothing.
   */
  start(sessionId: string, chatId: number, topicId: number | null, thinkingOnly = false): boolean {
    // Only a private chat has a positive id, and Telegram shows drafts only there.
    if (this.stopped || chatId <= 0 || this.refused.has(chatId) || !this.options.enabled()) return false;
    const existing = this.drafts.get(sessionId);
    if (existing !== undefined) {
      if (existing.paused) {
        existing.paused = false;
        existing.dirty = true;
      }
    } else {
      this.drafts.set(sessionId, {
        sessionId,
        chatId,
        topicId,
        thinkingOnly,
        draftId: this.newDraftId(sessionId),
        text: "",
        dirty: true,
        paused: false,
        lastSentAt: 0,
      });
    }
    this.runChat(chatId);
    return true;
  }

  /** Reads the events that change the preview: the pieces of a block, a sent block and a tool call. */
  observe(event: SessionEvent): void {
    const draft = this.drafts.get(event.sessionId);
    if (draft === undefined) return;
    if (event.kind === "text_delta") {
      if (draft.thinkingOnly) return;
      if (event.startsBlock === true) this.newBlock(draft);
      draft.text += event.text;
      draft.dirty = true;
    } else if (event.kind === "tool_started" && draft.text.length > 0) {
      this.newBlock(draft);
    }
  }

  /** The bot sent a block as a message, which removed the draft: "Thinking…" comes back at once. */
  sent(sessionId: string): void {
    const draft = this.drafts.get(sessionId);
    if (draft !== undefined) this.newBlock(draft);
  }

  /** A request waits for the person. Its card must not sit under a preview. */
  pause(sessionId: string): void {
    const draft = this.drafts.get(sessionId);
    if (draft !== undefined) draft.paused = true;
  }

  /** The turn ended: no call starts after this one. */
  end(sessionId: string): void {
    this.drafts.delete(sessionId);
    for (const [id, owner] of this.draftIds) if (owner === sessionId) this.draftIds.delete(id);
  }

  /**
   * Waits for the draft call that runs for a turn, at most a short time. A message that must come
   * after the preview, such as the answer or a card, waits for it: a late draft would show over it.
   */
  async settled(sessionId: string): Promise<void> {
    const call = this.inFlight.get(sessionId);
    if (call === undefined) return;
    await Promise.race([call, this.options.sleep(settleLimitMs)]);
  }

  /** The turn whose Stop button the person tapped, or null for a draft that Eva does not know. */
  sessionOfStop(chatId: number, topicId: number | null, draftId: number): string | null {
    const sessionId = this.draftIds.get(draftId);
    if (sessionId === undefined) return null;
    const draft = this.drafts.get(sessionId);
    if (draft?.chatId !== chatId || draft.topicId !== topicId) return null;
    return sessionId;
  }

  /** The bot stops: no call starts any more. */
  stop(): void {
    this.stopped = true;
    this.drafts.clear();
    this.draftIds.clear();
  }

  private newBlock(draft: Draft): void {
    draft.text = "";
    draft.dirty = true;
    // A new id shows the next block as a new draft, not as an edit of the old one.
    draft.draftId = this.newDraftId(draft.sessionId);
  }

  private newDraftId(sessionId: string): number {
    const id = this.nextDraftId;
    this.nextDraftId = (this.nextDraftId % draftIdRange) + 1;
    this.draftIds.set(id, sessionId);
    return id;
  }

  /** One loop for each chat: its topics take turns, so a chat never gets more than one call per interval. */
  private runChat(chatId: number): void {
    let chat = this.chats.get(chatId);
    if (chat === undefined) {
      chat = { looping: false, holdUntil: 0, plain: false };
      this.chats.set(chatId, chat);
    }
    if (chat.looping) return;
    chat.looping = true;
    const state = chat;
    void (async (): Promise<void> => {
      try {
        while (!this.stopped && this.hasDrafts(chatId)) {
          const draft = this.nextDue(chatId, state);
          if (draft !== null) await this.call(draft, state);
          await this.options.sleep(this.options.intervalMs ?? defaultIntervalMs);
        }
      } finally {
        state.looping = false;
      }
    })();
  }

  private hasDrafts(chatId: number): boolean {
    for (const draft of this.drafts.values()) if (draft.chatId === chatId) return true;
    return false;
  }

  /** The draft of the chat that waited longest for a call, or null when none needs one now. */
  private nextDue(chatId: number, chat: ChatState): Draft | null {
    const now = this.options.clock.now().getTime();
    if (now < chat.holdUntil) return null;
    let due: Draft | null = null;
    for (const draft of this.drafts.values()) {
      if (draft.chatId !== chatId || draft.paused) continue;
      const needed = draft.dirty || now - draft.lastSentAt >= (this.options.refreshMs ?? defaultRefreshMs);
      if (needed && (due === null || draft.lastSentAt < due.lastSentAt)) due = draft;
    }
    return due;
  }

  private async call(draft: Draft, chat: ChatState): Promise<void> {
    draft.dirty = false;
    draft.lastSentAt = this.options.clock.now().getTime();
    const run = this.options.api
      .call("sendMessageDraft", {
        chat_id: draft.chatId,
        ...threadOf(draft.topicId),
        draft_id: draft.draftId,
        ...previewOf(draft.text, chat.plain),
        can_stop: true,
        // Eva sends her own last word ("Stopped."), so a half answer must not stay on the screen.
        keep_on_stop: false,
      })
      .then(
        () => undefined,
        (error: unknown) => {
          this.failed(draft, chat, error);
        },
      );
    this.inFlight.set(draft.sessionId, run);
    await run;
    if (this.inFlight.get(draft.sessionId) === run) this.inFlight.delete(draft.sessionId);
  }

  /** A 429 skips the draft; a refused HTML goes as plain text; any other refusal turns the preview off. */
  private failed(draft: Draft, chat: ChatState, error: unknown): void {
    const code = error instanceof TelegramError ? error.code : 0;
    if (code === 429) {
      const seconds = error instanceof TelegramError ? (error.retryAfterSeconds ?? 1) : 1;
      chat.holdUntil = this.options.clock.now().getTime() + seconds * 1_000;
      return;
    }
    if (code === 400 && !chat.plain && (error as TelegramError).description.includes("can't parse entities")) {
      chat.plain = true;
      draft.dirty = true;
      return;
    }
    if (code >= 400 && code < 500) {
      this.refused.add(draft.chatId);
      this.logOnce("Telegram refused a live preview; this chat shows typing instead.", draft.chatId, error);
      for (const other of [...this.drafts.values()]) {
        if (other.chatId !== draft.chatId) continue;
        this.end(other.sessionId);
        this.options.fallBack(other.sessionId);
      }
      return;
    }
    // A network error or an outage: the next call tries again, and the answer never depends on it.
    this.logOnce("A live preview call failed.", draft.chatId, error);
  }

  private logOnce(message: string, chatId: number, error: unknown): void {
    if (this.logged) return;
    this.logged = true;
    this.options.logger?.log("warn", message, { chatId, reason: String(error) });
  }
}

/**
 * The draft text. The converter escapes all text and adds only tags that it closes, so a half
 * written answer gives valid HTML too: an open code fence becomes a code block. Telegram takes at
 * most 4096 characters, so a long answer shows its end. A marker line that is still being written
 * stays out (lesson 124).
 */
export function previewOf(markdown: string, plain: boolean): { text: string; parse_mode?: "HTML" } {
  const lines = markdown.split("\n");
  if (/^\s*\[\[/.test(lines.at(-1) ?? "") && !(lines.at(-1) ?? "").includes("]]")) lines.pop();
  const text = extractFileMarkers(lines.join("\n")).text;
  if (text.length === 0) return { text: "" };
  if (plain) return { text: tailOf(text, telegramMessageLimit) };
  const last = toTelegramParts(text).at(-1);
  return { text: last?.html ?? "", parse_mode: "HTML" };
}

/** The last `limit` UTF-16 units, never half of an emoji: Telegram refuses a lone surrogate. */
function tailOf(text: string, limit: number): string {
  let start = Math.max(0, text.length - limit);
  const code = text.charCodeAt(start);
  if (start > 0 && code >= 0xdc00 && code <= 0xdfff) start += 1;
  return text.slice(start);
}
