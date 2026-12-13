/**
 * The pairing of the bot with one chat, and what the bot says to anyone else. The bot is
 * private (lessons 63, 127): a stranger learns nothing useful, and cannot guess the code.
 */
import type { Clock } from "../../shared/clock.ts";

/** The wrong codes that one chat may send before the bot stops answering it. */
const wrongCodeLimit = 5;
const lockMs = 15 * 60_000;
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

export class TelegramPairing {
  private readonly clock: Clock;
  /** The wrong codes of each chat since its last lock. */
  private readonly wrongCodes: Map<number, number>;
  /** The end of the silence of each locked chat (ms). */
  private readonly lockedUntil: Map<number, number>;
  /** When each stranger got the last notice (ms), so a chat of strangers cannot make the bot spam. */
  private readonly noticed: Map<string, number>;

  constructor(clock: Clock) {
    this.clock = clock;
    this.wrongCodes = new Map();
    this.lockedUntil = new Map();
    this.noticed = new Map();
  }

  /** A text from a chat while no chat is paired. */
  answer(chatId: number, text: string, code: string): PairingAnswer {
    const now = this.clock.now().getTime();
    // A locked chat gets no answer, not even for the right code: a guess must not win by luck.
    if ((this.lockedUntil.get(chatId) ?? 0) > now) return { kind: "silent" };
    if (holdsPairingCode(text, code)) return { kind: "paired" };
    // The Start button of a new bot sends a bare /start: it is no guess.
    if (/^\/start(@\w+)?$/i.test(text.trim())) return { kind: "reply", text: pairingHint };
    const wrong = (this.wrongCodes.get(chatId) ?? 0) + 1;
    if (wrong < wrongCodeLimit) {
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
    const last = this.noticed.get(key);
    if (last !== undefined && now - last < noticeEveryMs) return null;
    this.noticed.set(key, now);
    return inPairedChat ? otherPersonText : privateText;
  }
}
