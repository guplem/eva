/** The parts of a Telegram update that the bot reads, and the helpers that read them. */

interface TelegramChat {
  readonly id: number;
}

export interface TelegramFile {
  readonly file_id: string;
  readonly file_unique_id?: string;
  readonly file_size?: number;
  readonly file_name?: string;
}

interface TelegramPhotoSize extends TelegramFile {
  readonly width: number;
  readonly height: number;
}

export interface TelegramMessage {
  readonly message_id?: number;
  readonly chat: TelegramChat;
  readonly from?: { readonly id: number };
  readonly text?: string;
  readonly caption?: string;
  readonly document?: TelegramFile;
  readonly voice?: TelegramFile;
  readonly audio?: TelegramFile;
  /** One photo in several sizes. */
  readonly photo?: readonly TelegramPhotoSize[];
  /** When the message was sent, and when it was last edited, in seconds since 1970. */
  readonly date?: number;
  readonly edit_date?: number;
  /** A shared point. A live location comes back as edits of the same message while it lasts. */
  readonly location?: {
    readonly latitude: number;
    readonly longitude: number;
    readonly horizontal_accuracy?: number;
    readonly live_period?: number;
  };
  readonly message_thread_id?: number;
  readonly is_topic_message?: boolean;
  /** The message that this one replies to, such as a question of the model. */
  readonly reply_to_message?: {
    readonly message_id: number;
    readonly text?: string;
    readonly caption?: string;
    /** Set on the first message of a topic, which Telegram gives as the reply of each message in it. */
    readonly forum_topic_created?: unknown;
  };
  /** The part of the replied message that the person selected. */
  readonly quote?: { readonly text: string };
  /** Set on a message that the person forwarded from somewhere else. */
  readonly forward_origin?: unknown;
  /** The same for each photo or file of one album. */
  readonly media_group_id?: string;
}

export interface TelegramUpdate {
  readonly update_id: number;
  readonly message?: TelegramMessage;
  /** Telegram sends each move of a live location as an edit of its message. */
  readonly edited_message?: TelegramMessage;
  readonly callback_query?: {
    readonly id: string;
    readonly from?: { readonly id: number };
    readonly data?: string;
    readonly message?: TelegramMessage;
  };
  /** The person tapped Stop on a live preview (MessageGenerationStopped, #1383). */
  readonly stopped_message_generation?: {
    readonly chat: TelegramChat;
    readonly message_thread_id?: number;
    readonly draft_id: number;
  };
}

/** A pressed button. */
export type ButtonPress = NonNullable<TelegramUpdate["callback_query"]>;

/**
 * Message contents that Eva cannot read yet: the Telegram field, then its name in the reply.
 * A venue also carries a location, which Eva does not keep: a venue is a place to talk about, not where the person is. A service message (a new topic, a pin) gets no reply.
 */
const unreadableContents: readonly (readonly [string, string])[] = [
  ["sticker", "stickers"],
  ["video", "videos"],
  ["video_note", "video notes"],
  ["animation", "GIFs"],
  ["venue", "places"],
  ["contact", "contacts"],
  ["poll", "polls"],
  ["dice", "dice"],
];

/** The topic of a message, or null for the main chat. */
export function topicOf(message: TelegramMessage | undefined): number | null {
  return message?.is_topic_message === true ? (message.message_thread_id ?? null) : null;
}

export function keyOf(chatId: number, topicId: number | null): string {
  return `${String(chatId)}:${topicId === null ? "main" : String(topicId)}`;
}

export function threadOf(topicId: number | null): Record<string, number> {
  return topicId === null ? {} : { message_thread_id: topicId };
}

export function titleOf(text: string): string {
  const line = text.split("\n")[0]?.trim() ?? "Chat";
  return line.length > 60 ? `${line.slice(0, 59)}…` : line || "Chat";
}

/** The file that a message holds and Eva saves: a document, an audio file, or the largest size of a photo. */
export function receivedFileOf(message: TelegramMessage): TelegramFile | null {
  if (message.document !== undefined) return message.document;
  if (message.audio !== undefined) return message.audio;
  const largest = (message.photo ?? []).reduce<TelegramPhotoSize | null>(
    (best, size) => (best === null || size.width * size.height > best.width * best.height ? size : best),
    null,
  );
  if (largest === null) return null;
  // A photo has no file name; Telegram always sends it as a JPEG.
  return { ...largest, file_name: `photo-${largest.file_unique_id ?? largest.file_id}.jpg` };
}

/** The name of the content that Eva cannot read yet, or null. */
export function unreadableContentOf(message: TelegramMessage): string | null {
  return unreadableContents.find(([field]) => field in message)?.[1] ?? null;
}

/** The reply to a shared location. A live location moves on as edits, which get no reply. */
export function locationThanks(message: TelegramMessage): string {
  return message.location?.live_period === undefined
    ? "Saved. Eva uses this location until your phone sends a new one."
    : "Thanks. Eva keeps your location while you share it.";
}
