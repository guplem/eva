/**
 * How the bot reads a message from the person before it acts: a command or a message for Eva,
 * the quoted text of a reply, the photos of one album, and the order of each topic's messages.
 */
import type { TelegramMessage } from "./telegram-messages.ts";

/** A first word that has the shape of a command, with an optional bot name after "@". */
const commandShape = /^\/([A-Za-z0-9_]+)(?:@(\w+))?$/;
/** The quoted text that Eva gets, in code points. A long quote adds little and costs tokens. */
const quoteLimit = 500;
/** Telegram sends each photo of an album as its own update, close together. */
export const albumQuietMs = 1_500;

export type ParsedText =
  /** One of Eva's commands, in lower case, with the words after it. */
  /** `after` is the text after the command, with its lines: `rest` is the same text as words. */
  | { readonly kind: "command"; readonly name: string; readonly rest: readonly string[]; readonly after: string }
  /** A word with the shape of a command that Eva does not know, as the person typed it. */
  | { readonly kind: "unknown"; readonly word: string }
  /** A command for another bot in a group. */
  | { readonly kind: "other_bot" }
  /** Any other text, such as a path: a message for Eva. */
  | { readonly kind: "message" };

/**
 * Reads the first word of a text. A phone keyboard can type "/Stop", so the case does not count.
 * With no known bot name (getMe failed), every "@name" counts as this bot.
 */
export function parseText(text: string, known: readonly string[], botName: string | null): ParsedText {
  const [first = "", ...rest] = text.trim().split(/\s+/);
  const match = commandShape.exec(first);
  if (match === null) return { kind: "message" };
  const target = match[2];
  if (target !== undefined && botName !== null && target.toLowerCase() !== botName.toLowerCase()) {
    return { kind: "other_bot" };
  }
  const name = (match[1] ?? "").toLowerCase();
  return known.includes(name)
    ? { kind: "command", name, rest, after: text.trim().replace(/^\S+\s*/, "") }
    : { kind: "unknown", word: `/${match[1] ?? ""}` };
}

export function unknownCommandText(word: string): string {
  return `Eva does not know ${word}. Your message was not sent. /help shows the commands.`;
}

/**
 * The lines that tell Eva what a message refers to: a forward, and the quoted text of a reply.
 * Empty for a plain message. The quote is the part that the person selected, when there is one.
 */
export function replyContextOf(message: TelegramMessage): string {
  const lines: string[] = [];
  if (message.forward_origin !== undefined) lines.push("[The person forwards this message]");
  const replied = message.reply_to_message;
  // In a topic, Telegram marks each message as a reply to the topic's first message.
  const topicStart =
    replied !== undefined &&
    ("forum_topic_created" in replied ||
      (message.is_topic_message === true && replied.message_id === message.message_thread_id));
  const quoted = (message.quote?.text ?? replied?.text ?? replied?.caption ?? "").trim();
  if (replied !== undefined && !topicStart && quoted.length > 0) {
    lines.push(
      "[The person replies to this message]",
      ...cutQuote(quoted)
        .split("\n")
        .map((line) => `> ${line}`),
    );
  }
  return lines.join("\n");
}

/** Cuts by code point, so a cut never splits a surrogate pair. */
function cutQuote(text: string): string {
  const points = Array.from(text);
  return points.length <= quoteLimit ? text : `${points.slice(0, quoteLimit).join("")}…`;
}

/** The context lines, then the person's words. */
export function withContext(context: string, text: string): string {
  return context.length === 0 ? text : `${context}\n\n${text}`.trim();
}

/**
 * Gathers the messages of one album. The first message gets the whole album once no new part
 * came for the quiet time; the later parts join it.
 */
export class AlbumGatherer<Message> {
  private readonly open: Map<string, { readonly messages: Message[]; parts: number }>;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly quietMs: number;

  constructor(wait: (ms: number) => Promise<void>, quietMs: number = albumQuietMs) {
    this.open = new Map();
    this.wait = wait;
    this.quietMs = quietMs;
  }

  /** Adds a part. Returns the whole album for the first part, and null for a later part. */
  add(albumKey: string, message: Message): Promise<Message[]> | null {
    const album = this.open.get(albumKey);
    if (album !== undefined) {
      album.messages.push(message);
      album.parts += 1;
      return null;
    }
    const created = { messages: [message], parts: 1 };
    this.open.set(albumKey, created);
    return this.gather(albumKey, created);
  }

  private async gather(albumKey: string, album: { readonly messages: Message[]; parts: number }): Promise<Message[]> {
    let seen = 0;
    while (seen !== album.parts) {
      seen = album.parts;
      await this.wait(this.quietMs);
    }
    this.open.delete(albumKey);
    return album.messages;
  }
}

/**
 * Runs the work of each topic in order, apart from the poll loop. A voice note or a download
 * takes time, so /stop and the buttons must not wait for it, and a later text must not overtake it.
 */
export class TopicQueue {
  private readonly chains: Map<string, Promise<void>>;

  constructor() {
    this.chains = new Map();
  }

  /** True when the topic has no work in line. */
  isIdle(key: string): boolean {
    return !this.chains.has(key);
  }

  /** Runs the work after the earlier work of the topic. A failure goes to `failed` and never blocks the next work. */
  add(key: string, work: () => Promise<void>, failed: (error: unknown) => Promise<void>): Promise<void> {
    const next = (this.chains.get(key) ?? Promise.resolve())
      .then(work)
      .catch(failed)
      .catch(() => undefined);
    this.chains.set(key, next);
    return next.then(() => {
      if (this.chains.get(key) === next) this.chains.delete(key);
    });
  }
}
