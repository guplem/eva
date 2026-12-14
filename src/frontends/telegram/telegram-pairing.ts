/**
 * The pairing of the bot with one chat, and what the bot says to anyone else. The bot is
 * private (lessons 63, 127): a stranger learns nothing useful, and cannot guess the code.
 */
import type { Clock } from "../../shared/clock.ts";

/** The wrong codes that one chat may send in a window before the bot stops answering it. */
const wrongCodeLimit = 5;
/** The window of the wrong codes, and the silence of a locked chat. */
const lockMs = 15 * 60_000;
/** The wrong codes from all chats in a window before the bot stops answering any guess. */
const globalWrongCodeLimit = 30;
const noticeEveryMs = 24 * 60 * 60_000;

/** The first message in a paired chat: what to do next, in a few short lines. */
export const pairedText = [
  "Paired. This chat now talks to Eva.",
  "Write to her as you would write to a person.",
  "Send /new to start a new chat, and /help to see all the commands.",
  "Send /link to open Eva's page on any device.",
].join("\n");

const pairingHint =
  "This bot is private. To pair it, send the pairing code from Settings, Connections, Telegram, on Eva's page.";
const lockedText = "That code is wrong again. This chat can try again in 15 minutes.";
const privateText = "This bot is private.";
const otherPersonText = "Only the person who paired Eva can use her here.";

/** What the bot does with a message while no chat is paired. */
export type PairingAnswer =
  { readonly kind: "paired" } | { readonly kind: "reply"; readonly text: string } | { readonly kind: "silent" };

/**
 * The code as a person sends it: typed in any letter case with spaces around it, or after
 * `/start`, as a `t.me/<bot>?start=<code>` link sends it.
 */
export function holdsPairingCode(text: string, code: string): boolean {
  if (code === "") return false;
  const words = text.trim().split(/\s+/);
  const sent = words.length === 2 && /^\/start(@\w+)?$/i.test(words[0] ?? "") ? words[1] : words.join(" ");
  return sent?.toUpperCase() === code.toUpperCase();
}

/** Wrong codes in one window, from one chat or from all chats. */
interface GuessWindow {
  count: number;
  readonly since: number;
}

/** A text with the shape of a code: `EVA-` in any case, or a word after `/start`. Any other text is no guess. */
function looksLikeCode(text: string): boolean {
  const trimmed = text.trim();
  return /^eva-/i.test(trimmed) || /^\/start(@\w+)?\s+\S/i.test(trimmed);
}

export class TelegramPairing {
  private readonly clock: Clock;
  /** The wrong codes of each chat in its current window. */
  private readonly wrongCodes: Map<number, GuessWindow>;
  /** The wrong codes of all chats in the current window, so a crowd of chats cannot guess at speed. */
  private allWrongCodes: GuessWindow | null;
  /** The end of the silence of each locked chat (ms). */
  private readonly lockedUntil: Map<number, number>;
  /** When each stranger, or each chat that got the pairing hint, got the last notice (ms), so nobody can make the bot spam. */
  private readonly noticed: Map<string, number>;

  constructor(clock: Clock) {
    this.clock = clock;
    this.wrongCodes = new Map();
    this.allWrongCodes = null;
    this.lockedUntil = new Map();
    this.noticed = new Map();
  }

  /** A text from a chat while no chat is paired. */
  answer(chatId: number, text: string, code: string): PairingAnswer {
    const now = this.clock.now().getTime();
    this.prune(now);
    // A locked chat gets no answer, not even for the right code: a guess must not win by luck.
    if (this.lockedUntil.has(chatId)) return { kind: "silent" };
    // The global cap leaves the right code alone: 30 guesses cannot find it, and a crowd must not block the owner.
    if (holdsPairingCode(text, code)) return { kind: "paired" };
    if ((this.allWrongCodes?.count ?? 0) >= globalWrongCodeLimit) return { kind: "silent" };
    // A bare /start, from the Start button of a new bot, or a "hi" is no guess.
    if (!looksLikeCode(text)) {
      // Such texts never lock the chat, so only the notice window keeps them from making the bot spam.
      const key = `hint:${String(chatId)}`;
      if (this.noticed.has(key)) return { kind: "silent" };
      this.noticed.set(key, now);
      return { kind: "reply", text: pairingHint };
    }
    this.allWrongCodes ??= { count: 0, since: now };
    this.allWrongCodes.count += 1;
    const wrong = this.wrongCodes.get(chatId) ?? { count: 0, since: now };
    wrong.count += 1;
    if (wrong.count < wrongCodeLimit) {
      this.wrongCodes.set(chatId, wrong);
      return { kind: "reply", text: pairingHint };
    }
    this.wrongCodes.delete(chatId);
    this.lockedUntil.set(chatId, now + lockMs);
    return { kind: "reply", text: lockedText };
  }

  /**
   * The reply to a message from anyone but the paired person, at most once a day for each of
   * them, or null for silence. In the paired group, the line says only why the bot does not act.
   */
  strangerReply(chatId: number, userId: number | null, inPairedChat: boolean): string | null {
    const key = inPairedChat ? `user:${String(userId)}` : `chat:${String(chatId)}`;
    const now = this.clock.now().getTime();
    this.prune(now);
    if (this.noticed.has(key)) return null;
    this.noticed.set(key, now);
    return inPairedChat ? otherPersonText : privateText;
  }

  /** Forgets the windows, locks and notices that ended, so the maps stay small. */
  private prune(now: number): void {
    for (const [chatId, until] of this.lockedUntil) if (until <= now) this.lockedUntil.delete(chatId);
    for (const [chatId, wrong] of this.wrongCodes) if (wrong.since + lockMs <= now) this.wrongCodes.delete(chatId);
    if (this.allWrongCodes !== null && this.allWrongCodes.since + lockMs <= now) this.allWrongCodes = null;
    for (const [key, at] of this.noticed) if (now - at >= noticeEveryMs) this.noticed.delete(key);
  }
}
