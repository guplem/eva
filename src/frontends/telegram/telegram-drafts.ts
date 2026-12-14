/**
 * The live preview of an answer in a private chat (#1383). Telegram shows a draft for about 30
 * seconds, and the bot's next message replaces it. So the draft is only a preview: the finished
 * blocks still go as messages, in the bot's order. A draft never waits in that order. A refusal
 * that says the chat cannot have drafts turns the preview off for its chat, so the chat shows
 * "typing" again. Any other refusal ends only that draft.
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
  draftId: number;
  /** The number of the block that the draft shows; it grows with each new block. */
  block: number;
  /** The block of each finished text, by its message id, until the bot sends it. */
  readonly finished: Map<string, number>;
  /** The Markdown of the block so far. Empty shows "Thinking…". */
  text: string;
  /** The text changed since the last call. */
  dirty: boolean;
  /** A request waits for the person: the card must be what the chat shows. */
  paused: boolean;
  /**
   * The bot sent the block, which removed the draft. No call until the next piece or tool: the
   * turn may end now, and no API call removes a draft, so a "Thinking…" would stay with no work.
   */
  hidden: boolean;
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
  /** The kinds of failure already logged for this chat, so each reason shows once. */
  readonly logged: Set<"refused" | "draft refused" | "network">;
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
  }

  /**
   * Shows the preview of a turn. False when the chat cannot have one: a group, the setting, or a
   * refusal. Then the bot shows "typing". A second start of a running turn changes nothing.
   */
  start(sessionId: string, chatId: number, topicId: number | null): boolean {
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
        draftId: this.newDraftId(sessionId),
        block: 0,
        finished: new Map(),
        text: "",
        dirty: true,
        paused: false,
        hidden: false,
        lastSentAt: 0,
      });
    }
    this.runChat(chatId);
    return true;
  }

  /** Reads the events that change the preview: the pieces of a block, a finished block and a tool call. */
  observe(event: SessionEvent): void {
    const draft = this.drafts.get(event.sessionId);
    if (draft === undefined) return;
    if (event.kind === "text_delta") {
      if (event.startsBlock === true) this.newBlock(draft);
      draft.hidden = false;
      draft.text += event.text;
      draft.dirty = true;
    } else if (event.kind === "text") {
      draft.finished.set(event.messageId, draft.block);
    } else if (event.kind === "tool_started" && (draft.text.length > 0 || draft.hidden)) {
      this.newBlock(draft);
      draft.hidden = false;
    }
  }

  /**
   * The bot sent the finished text with this message id, which removed the draft. The preview
   * waits for the next piece or tool. A newer block that already started keeps its preview.
   */
  sent(sessionId: string, messageId: string): void {
    const draft = this.drafts.get(sessionId);
    if (draft === undefined) return;
    const block = draft.finished.get(messageId);
    draft.finished.delete(messageId);
    if (block !== draft.block) return;
    draft.text = "";
    draft.dirty = false;
    draft.hidden = true;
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

  /**
   * The turn whose Stop button the person tapped, and the topic of its draft, or null for a draft
   * that Eva does not know. Eva issued the draft id, so it names the turn: the thread id of the
   * update can differ, as for the main chat of a private chat with topics.
   */
  sessionOfStop(chatId: number, draftId: number): { sessionId: string; topicId: number | null } | null {
    const sessionId = this.draftIds.get(draftId);
    if (sessionId === undefined) return null;
    const draft = this.drafts.get(sessionId);
    if (draft?.chatId !== chatId) return null;
    return { sessionId, topicId: draft.topicId };
  }

  /** The bot stops: no call starts any more. */
  stop(): void {
    this.stopped = true;
    this.drafts.clear();
    this.draftIds.clear();
  }

  private newBlock(draft: Draft): void {
    draft.block += 1;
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
      chat = { looping: false, holdUntil: 0, plain: false, logged: new Set() };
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
      if (draft.chatId !== chatId || draft.paused || draft.hidden) continue;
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
          // A late answer for a draft that ended or was replaced, such as after a Stop tap, changes nothing.
          if (this.drafts.get(draft.sessionId) !== draft) return;
          this.failed(draft, chat, error);
        },
      );
    this.inFlight.set(draft.sessionId, run);
    await run;
    if (this.inFlight.get(draft.sessionId) === run) this.inFlight.delete(draft.sessionId);
  }

  /**
   * A 429 skips the draft; a refused HTML goes as plain text. A refusal that says the chat cannot
   * have drafts turns the preview off for the chat. Any other refusal, such as a gone topic, ends
   * only this draft.
   */
  private failed(draft: Draft, chat: ChatState, error: unknown): void {
    if (!(error instanceof TelegramError) || error.code < 400 || error.code >= 500) {
      // A network error or an outage: the next call tries again, and the answer never depends on it.
      this.logOnce(chat, "network", "A live preview call failed.", draft.chatId, error);
      return;
    }
    if (error.code === 429) {
      chat.holdUntil = this.options.clock.now().getTime() + (error.retryAfterSeconds ?? 1) * 1_000;
      return;
    }
    if (error.code === 400 && !chat.plain && error.description.includes("can't parse entities")) {
      chat.plain = true;
      draft.dirty = true;
      return;
    }
    if (!refusesChat(error)) {
      this.logOnce(
        chat,
        "draft refused",
        "Telegram refused a live preview; this chat shows typing instead.",
        draft.chatId,
        error,
      );
      this.end(draft.sessionId);
      this.options.fallBack(draft.sessionId);
      return;
    }
    this.refused.add(draft.chatId);
    this.logOnce(
      chat,
      "refused",
      "Telegram refused live previews; this chat shows typing until a restart.",
      draft.chatId,
      error,
    );
    for (const other of [...this.drafts.values()]) {
      if (other.chatId !== draft.chatId) continue;
      this.end(other.sessionId);
      this.options.fallBack(other.sessionId);
    }
  }

  private logOnce(
    chat: ChatState,
    kind: "refused" | "draft refused" | "network",
    message: string,
    chatId: number,
    error: unknown,
  ): void {
    if (chat.logged.has(kind)) return;
    chat.logged.add(kind);
    this.options.logger?.log("warn", message, { chatId, reason: String(error) });
  }
}

/**
 * True when a refusal says that the chat cannot have drafts at all: an older Bot API or app, a
 * chat that is no private chat, or a blocked bot. Telegram gives no structured field for this,
 * so the code and the description are the only signal.
 */
function refusesChat(error: TelegramError): boolean {
  return (
    error.code === 403 ||
    error.code === 404 ||
    error.code === 405 ||
    /method|not supported|not available|not implemented|unknown|private|chat not found|PEER_ID_INVALID/i.test(
      error.description,
    )
  );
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
