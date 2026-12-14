/**
 * A fake Telegram Bot API server for tests. It records every call,
 * serves the updates a test queues, and can answer a method with an error.
 * It refuses what the real Bot API refuses: a text too long after parsing, HTML that Telegram
 * does not take, a lone surrogate, an unknown or deleted topic, an unknown message, an
 * unchanged edit, and the limits of buttons, commands, topic names and button answers.
 */
import type { Server } from "bun";

export interface RecordedCall {
  readonly method: string;
  readonly params: Record<string, unknown>;
  /** What the fake answered; undefined for an error. */
  result?: unknown;
}

interface ScriptedError {
  readonly code: number;
  readonly description: string;
  readonly retryAfterSeconds: number | null;
  remaining: number;
}

/** An error answer, as the real Bot API gives it. */
interface Refusal {
  readonly code: number;
  readonly description: string;
  readonly parameters?: Record<string, unknown>;
}

interface StoredMessage {
  text: string;
  markup: string;
}

/** Telegram's limit for the text of a message, after it parses the entities. */
const textLimit = 4_096;
/** The tags that Telegram's HTML takes, with the attributes each may carry. */
const allowedTags: Readonly<Record<string, readonly string[]>> = {
  b: [],
  strong: [],
  i: [],
  em: [],
  u: [],
  ins: [],
  s: [],
  strike: [],
  del: [],
  span: ["class"],
  "tg-spoiler": [],
  a: ["href"],
  code: ["class"],
  pre: [],
  blockquote: ["expandable"],
  "tg-emoji": ["emoji-id"],
  "tg-time": ["unix", "format"],
};
/** Rich messages (Bot API 10.1): at most 32768 characters and 500 blocks. */
const richTextLimit = 32_768;
const richBlockLimit = 500;
const lonePattern = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const commandPattern = /^[a-z0-9_]{1,32}$/;

export class FakeTelegram {
  readonly calls: RecordedCall[] = [];
  readonly token = "123456:fake-telegram-token-for-tests";
  private readonly updates: Record<string, unknown>[] = [];
  private readonly errors = new Map<string, ScriptedError>();
  /** A slow connection: each sendMessage answers after this wait, so the order of the sends shows. */
  sendDelayMs = 0;
  private nextUpdateId = 1;
  private nextMessageId = 100;
  private nextTopicId = 500;
  private readonly server: Server<undefined>;
  private readonly files = new Map<string, Uint8Array<ArrayBuffer>>();
  /** The topics that exist, by `<chatId>:<topicId>`, with their names: opened by the bot, or seen in an update. */
  private readonly topics = new Map<string, string>();
  /** The messages in the chats, by `<chatId>:<messageId>`, for edits and deletes. */
  private readonly messages = new Map<string, StoredMessage>();
  private readonly noTopicChats = new Set<number>();
  /** Old group ids that became a supergroup, with the new id. */
  private readonly migrations = new Map<number, number>();
  private webhook = false;
  /** The bot's settings and texts (part C of #1383): `getMe` shows the settings. */
  readonly bot = new FakeBotSetup();
  /** Rich messages (#1383, part B): the description of the 400 that each sendRichMessage gets, or null. */
  private richRefusal: string | null = null;

  constructor() {
    this.server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const url = new URL(request.url);
        if (url.pathname.startsWith("/file/")) {
          const bytes = this.files.get(url.pathname.split("/").slice(3).join("/"));
          return bytes === undefined ? new Response("missing", { status: 404 }) : new Response(bytes);
        }
        const method = url.pathname.split("/").pop() ?? "";
        const params = await readParams(request);
        const call: RecordedCall = { method, params };
        this.calls.push(call);
        if (method === "sendMessage" && this.sendDelayMs > 0) await Bun.sleep(this.sendDelayMs);
        const error = this.errors.get(method);
        if (error !== undefined && error.remaining > 0) {
          error.remaining -= 1;
          return refusalResponse({
            code: error.code,
            description: error.description,
            ...(error.retryAfterSeconds === null ? {} : { parameters: { retry_after: error.retryAfterSeconds } }),
          });
        }
        const refusal = this.check(method, params);
        if (refusal !== null) return refusalResponse(refusal);
        call.result = this.result(method, params);
        return Response.json({ ok: true, result: call.result });
      },
    });
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${String(this.server.port)}`;
  }

  /** A text message from a chat, optionally inside a topic. */
  sendText(chatId: number, text: string, topicId?: number, fromId: number = chatId): void {
    if (topicId !== undefined) this.openTopic(chatId, topicId);
    const messageId = this.nextMessageId++;
    this.messages.set(messageKey(chatId, messageId), { text, markup: "" });
    this.updates.push({
      update_id: this.nextUpdateId++,
      message: {
        message_id: messageId,
        chat: { id: chatId, type: "private" },
        from: { id: fromId },
        date: unixNow(),
        text,
        ...(topicId === undefined ? {} : { message_thread_id: topicId, is_topic_message: true }),
      },
    });
  }

  /**
   * A button press on a message: the newest message that shows the button, or else a message
   * that the fake adds. With `inaccessible`, Telegram no longer gives the message: it sends only
   * its chat, its id and a date of 0.
   */
  pressButton(
    chatId: number,
    data: string,
    topicId?: number,
    fromId: number = chatId,
    options: { readonly inaccessible?: boolean } = {},
  ): void {
    if (topicId !== undefined) this.openTopic(chatId, topicId);
    const messageId = this.messageWithButton(chatId, data);
    const chat = { id: chatId, type: "private" };
    this.updates.push({
      update_id: this.nextUpdateId++,
      callback_query: {
        id: `callback-${String(this.nextUpdateId)}`,
        from: { id: fromId },
        data,
        message:
          options.inaccessible === true
            ? { chat, message_id: messageId, date: 0 }
            : {
                message_id: messageId,
                chat,
                date: unixNow(),
                ...(topicId === undefined ? {} : { message_thread_id: topicId, is_topic_message: true }),
              },
      },
    });
  }

  /** A file message from a chat: a document, a voice note or an audio file, with bytes that getFile serves. */
  sendFile(
    chatId: number,
    kind: "document" | "voice" | "audio",
    bytes: Uint8Array<ArrayBuffer>,
    options: { fileName?: string; topicId?: number; reportedSize?: number } = {},
  ): void {
    const { fileName, topicId } = options;
    if (topicId !== undefined) this.openTopic(chatId, topicId);
    const fileId = `file-${String(this.nextUpdateId)}`;
    this.files.set(`${fileId}.bin`, bytes);
    this.updates.push({
      update_id: this.nextUpdateId++,
      message: {
        message_id: this.nextMessageId++,
        chat: { id: chatId, type: "private" },
        date: unixNow(),
        [kind]: {
          file_id: fileId,
          file_size: options.reportedSize ?? bytes.length,
          ...(fileName === undefined ? {} : { file_name: fileName }),
        },
        ...(topicId === undefined ? {} : { message_thread_id: topicId, is_topic_message: true }),
      },
    });
  }

  /** A phone photo: Telegram sends several sizes, smallest first. Only the largest has bytes to download. */
  sendPhoto(chatId: number, bytes: Uint8Array<ArrayBuffer>, caption?: string): void {
    const fileId = `photo-${String(this.nextUpdateId)}`;
    this.files.set(`${fileId}.bin`, bytes);
    this.sendMessageWith(chatId, {
      photo: [
        { file_id: `${fileId}-small`, file_unique_id: `small-${fileId}`, width: 90, height: 60, file_size: 10 },
        { file_id: fileId, file_unique_id: `large-${fileId}`, width: 1280, height: 853, file_size: bytes.length },
      ],
      ...(caption === undefined ? {} : { caption }),
    });
  }

  /** A message with any other content, such as `{ sticker: {...} }` or a service message. */
  sendMessageWith(chatId: number, content: Record<string, unknown>): void {
    const topicId = content["message_thread_id"];
    if (typeof topicId === "number") this.openTopic(chatId, topicId);
    this.updates.push({
      update_id: this.nextUpdateId++,
      message: {
        message_id: this.nextMessageId++,
        chat: { id: chatId, type: "private" },
        from: { id: chatId },
        date: unixNow(),
        ...content,
      },
    });
  }

  /** An edit of an earlier message, as Telegram sends each move of a live location. */
  editMessageWith(chatId: number, content: Record<string, unknown>): void {
    this.updates.push({
      update_id: this.nextUpdateId++,
      edited_message: {
        message_id: this.nextMessageId - 1,
        chat: { id: chatId, type: "private" },
        from: { id: chatId },
        date: unixNow(),
        ...content,
      },
    });
  }

  // Incoming message shapes (#1382, group 3).

  /** An album: one update per photo with the same media_group_id. Only the first photo holds the caption. */
  sendAlbum(chatId: number, photos: readonly Uint8Array<ArrayBuffer>[], caption?: string): void {
    const groupId = `album-${String(this.nextUpdateId)}`;
    for (const [index, bytes] of photos.entries()) {
      const fileId = `photo-${String(this.nextUpdateId)}`;
      this.files.set(`${fileId}.bin`, bytes);
      this.sendMessageWith(chatId, {
        media_group_id: groupId,
        photo: [
          { file_id: fileId, file_unique_id: `large-${fileId}`, width: 1280, height: 853, file_size: bytes.length },
        ],
        ...(index === 0 && caption !== undefined ? { caption } : {}),
      });
    }
  }

  /** A press on a button whose message Telegram no longer gives: an InaccessibleMessage, with date 0 and no topic. */
  pressOldButton(chatId: number, data: string): void {
    this.updates.push({
      update_id: this.nextUpdateId++,
      callback_query: {
        id: `callback-${String(this.nextUpdateId)}`,
        from: { id: chatId },
        data,
        message: { message_id: 1, chat: { id: chatId, type: "private" }, date: 0 },
      },
    });
  }

  // Live previews, the Stop button and the received sign (#1383, part A).

  /** The person taps Stop on a live preview: Telegram sends MessageGenerationStopped. */
  tapStop(chatId: number, draftId: number, topicId?: number): void {
    this.updates.push({
      update_id: this.nextUpdateId++,
      stopped_message_generation: {
        chat: { id: chatId, type: "private" },
        draft_id: draftId,
        ...(topicId === undefined ? {} : { message_thread_id: topicId }),
      },
    });
  }

  /** The draft calls, in order. */
  drafts(): RecordedCall[] {
    return this.callsTo("sendMessageDraft");
  }

  /** The next `times` calls of a method fail; a 429 can carry Telegram's `retry_after`. */
  failNext(
    method: string,
    code: number,
    description: string,
    times = 1,
    retryAfterSeconds: number | null = null,
  ): void {
    this.errors.set(method, { code, description, retryAfterSeconds, remaining: times });
  }

  /** The next `times` calls of a method meet a short outage of Telegram: a 502. */
  failNext5xx(method: string, times = 1): void {
    this.failNext(method, 502, "Bad Gateway", times);
  }

  /** A topic that exists in the chat, such as one that the person opened in the app. */
  openTopic(chatId: number, topicId: number, name = "Topic"): void {
    const key = topicKey(chatId, topicId);
    if (!this.topics.has(key)) this.topics.set(key, name);
  }

  /** The person deletes a topic in the app: each later call to it answers "message thread not found". */
  deleteTopicByPerson(topicId: number, chatId?: number): void {
    for (const key of [...this.topics.keys()])
      if (key.endsWith(`:${String(topicId)}`) && (chatId === undefined || key === topicKey(chatId, topicId)))
        this.topics.delete(key);
  }

  /** A chat with no topics, such as a group that is not a forum: createForumTopic fails there. */
  chatWithoutTopics(chatId: number): void {
    this.noTopicChats.add(chatId);
  }

  /** A webhook is set for the bot, so getUpdates answers 409 until deleteWebhook. */
  setWebhookActive(): void {
    this.webhook = true;
  }

  /**
   * A group becomes a supergroup with a new id. Telegram sends a service message, and refuses
   * each later call to the old id with `migrate_to_chat_id`.
   */
  migrateChat(oldId: number, newId: number): void {
    this.migrations.set(oldId, newId);
    this.updates.push({
      update_id: this.nextUpdateId++,
      message: {
        message_id: this.nextMessageId++,
        chat: { id: oldId, type: "group" },
        date: unixNow(),
        migrate_to_chat_id: newId,
      },
    });
  }

  callsTo(method: string): RecordedCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  sentTexts(): string[] {
    return this.callsTo("sendMessage").map((call) => String(call.params["text"]));
  }

  stop(): void {
    void this.server.stop(true);
  }

  private messageWithButton(chatId: number, data: string): number {
    const needle = JSON.stringify(data);
    let found: number | null = null;
    for (const [key, message] of this.messages)
      if (key.startsWith(`${String(chatId)}:`) && message.markup.includes(needle)) found = Number(key.split(":")[1]);
    if (found !== null) return found;
    const messageId = this.nextMessageId++;
    this.messages.set(messageKey(chatId, messageId), { text: "", markup: "" });
    return messageId;
  }

  /** The refusal that the real Bot API gives to a call, or null when it takes it. */
  private check(method: string, params: Record<string, unknown>): Refusal | null {
    const chatId = Number(params["chat_id"]);
    const migratedTo = this.migrations.get(chatId);
    if (migratedTo !== undefined)
      return {
        code: 400,
        description: "Bad Request: group chat was upgraded to a supergroup chat",
        parameters: { migrate_to_chat_id: migratedTo },
      };
    for (const value of Object.values(params))
      if (typeof value === "string" && lonePattern.test(value))
        return { code: 400, description: "Bad Request: strings must be encoded in UTF-8" };
    switch (method) {
      case "sendMessageDraft":
        return this.checkThread(params) ?? checkDraft(params);
      case "setMessageReaction":
        return this.messages.has(messageKey(chatId, Number(params["message_id"])))
          ? checkReaction(params["reaction"])
          : { code: 400, description: "Bad Request: message to react not found" };
      case "getUpdates":
        return this.webhook
          ? {
              code: 409,
              description:
                "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first",
            }
          : null;
      case "sendMessage":
        return this.checkThread(params) ?? checkText(params) ?? checkKeyboard(params["reply_markup"]);
      case "sendChatAction":
      case "sendDocument":
        return this.checkThread(params);
      case "editMessageText":
        return this.checkEdit(params);
      case "editMessageReplyMarkup":
        return this.messages.has(messageKey(chatId, Number(params["message_id"])))
          ? checkKeyboard(params["reply_markup"])
          : { code: 400, description: "Bad Request: message to edit not found" };
      case "deleteMessage":
        return this.messages.has(messageKey(chatId, Number(params["message_id"])))
          ? null
          : { code: 400, description: "Bad Request: message to delete not found" };
      case "createForumTopic":
        if (this.noTopicChats.has(chatId)) return { code: 400, description: "Bad Request: the chat is not a forum" };
        return checkTopicName(params["name"]) ?? checkTopicColor(params["icon_color"]);
      case "editForumTopic":
        return this.checkThread(params) ?? (params["name"] === undefined ? null : checkTopicName(params["name"]));
      case "deleteForumTopic":
        return this.checkThread(params);
      case "answerCallbackQuery":
        return typeof params["text"] === "string" && params["text"].length > 200
          ? { code: 400, description: "Bad Request: MESSAGE_TOO_LONG" }
          : null;
      case "setMyCommands":
        return checkCommands(params["commands"]) ?? checkScope(params["scope"]);
      case "sendRichMessage":
        return this.checkThread(params) ?? this.checkRich(params);
      default:
        return this.bot.check(method, params);
    }
  }

  // Rich messages (#1383, part B).

  /** The app of the person refuses rich messages from now on: each sendRichMessage gets a 400, as an old Bot API gives. */
  refuseRichMessages(description = "Bad Request: method not supported"): void {
    this.richRefusal = description;
  }

  /** The Markdown of each rich message that Telegram took. */
  sentRichMarkdown(): string[] {
    return this.callsTo("sendRichMessage")
      .filter((call) => call.result !== undefined)
      .map((call) => textOf((call.params["rich_message"] as { markdown?: unknown } | undefined)?.markdown));
  }

  /** Exactly one of markdown, html and blocks; at most 32768 characters and an estimated 500 blocks. */
  private checkRich(params: Record<string, unknown>): Refusal | null {
    if (this.richRefusal !== null) return { code: 400, description: this.richRefusal };
    const message = params["rich_message"];
    if (typeof message !== "object" || message === null)
      return { code: 400, description: "Bad Request: rich message must be non-empty" };
    const fields = ["markdown", "html", "blocks"].filter((field) => field in message);
    if (fields.length !== 1)
      return { code: 400, description: "Bad Request: exactly one of markdown, html and blocks must be used" };
    const text = textOf((message as Record<string, unknown>)[fields[0] ?? ""]);
    if (lonePattern.test(text)) return { code: 400, description: "Bad Request: strings must be encoded in UTF-8" };
    if (text.trim().length === 0) return { code: 400, description: "Bad Request: message text is empty" };
    if (Array.from(text).length > richTextLimit)
      return { code: 400, description: "Bad Request: RICH_MESSAGE_TOO_LONG" };
    // A list item, a table row, a paragraph and a quote each are a block: at most one per line.
    const blocks = text.split("\n").filter((line) => line.trim().length > 0).length;
    if (blocks > richBlockLimit) return { code: 400, description: "Bad Request: RICH_MESSAGE_TOO_MANY_BLOCKS" };
    return null;
  }

  private checkThread(params: Record<string, unknown>): Refusal | null {
    const topicId = params["message_thread_id"];
    if (topicId === undefined) return null;
    return this.topics.has(topicKey(Number(params["chat_id"]), Number(topicId)))
      ? null
      : { code: 400, description: "Bad Request: message thread not found" };
  }

  private checkEdit(params: Record<string, unknown>): Refusal | null {
    const stored = this.messages.get(messageKey(Number(params["chat_id"]), Number(params["message_id"])));
    if (stored === undefined) return { code: 400, description: "Bad Request: message to edit not found" };
    const refused =
      checkText(params) ??
      checkKeyboard(params["reply_markup"]) ??
      checkForceReplyEdit(stored.markup, params["reply_markup"]);
    if (refused !== null) return refused;
    if (stored.text === String(params["text"]) && stored.markup === markupOf(params["reply_markup"]))
      return {
        code: 400,
        description:
          "Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message",
      };
    return null;
  }

  private result(method: string, params: Record<string, unknown>): unknown {
    const chatId = Number(params["chat_id"]);
    switch (method) {
      case "getUpdates": {
        const offset = Number(params["offset"] ?? 0);
        while (this.updates.length > 0 && Number(this.updates[0]?.["update_id"]) < offset) this.updates.shift();
        // Telegram sends only the kinds of update that the bot asked for.
        const allowed = params["allowed_updates"];
        return this.updates.filter(
          (update) =>
            Number(update["update_id"]) >= offset &&
            (!Array.isArray(allowed) ||
              allowed.length === 0 ||
              Object.keys(update).some((key) => key !== "update_id" && allowed.includes(key))),
        );
      }
      case "deleteWebhook":
        this.webhook = false;
        return true;
      case "createForumTopic": {
        const topicId = this.nextTopicId++;
        this.topics.set(topicKey(chatId, topicId), textOf(params["name"]));
        return { message_thread_id: topicId, name: params["name"] };
      }
      case "editForumTopic":
        if (params["name"] !== undefined)
          this.topics.set(topicKey(chatId, Number(params["message_thread_id"])), textOf(params["name"]));
        return true;
      case "deleteForumTopic":
        this.topics.delete(topicKey(chatId, Number(params["message_thread_id"])));
        return true;
      case "sendMessage": {
        const messageId = this.nextMessageId++;
        this.messages.set(messageKey(chatId, messageId), {
          text: String(params["text"]),
          markup: markupOf(params["reply_markup"]),
        });
        return { message_id: messageId };
      }
      case "editMessageText": {
        const stored = this.messages.get(messageKey(chatId, Number(params["message_id"])));
        if (stored !== undefined) {
          stored.text = String(params["text"]);
          stored.markup = markupOf(params["reply_markup"]);
        }
        return true;
      }
      case "editMessageReplyMarkup": {
        const stored = this.messages.get(messageKey(chatId, Number(params["message_id"])));
        if (stored !== undefined) stored.markup = markupOf(params["reply_markup"]);
        return true;
      }
      case "deleteMessage":
        this.messages.delete(messageKey(chatId, Number(params["message_id"])));
        return true;
      case "getFile":
        return { file_id: params["file_id"], file_path: `${String(params["file_id"])}.bin` };
      case "sendDocument":
      case "sendRichMessage":
        return { message_id: this.nextMessageId++ };
      case "getMe":
        return { id: 1, is_bot: true, username: "eva_test_bot", ...this.bot.settings };
      default:
        return this.bot.result(method, params);
    }
  }
}

function refusalResponse(refusal: Refusal): Response {
  return Response.json(
    {
      ok: false,
      error_code: refusal.code,
      description: refusal.description,
      ...(refusal.parameters === undefined ? {} : { parameters: refusal.parameters }),
    },
    { status: refusal.code },
  );
}

function topicKey(chatId: number, topicId: number): string {
  return `${String(chatId)}:${String(topicId)}`;
}

function messageKey(chatId: number, messageId: number): string {
  return `${String(chatId)}:${String(messageId)}`;
}

function markupOf(markup: unknown): string {
  return markup === undefined ? "" : JSON.stringify(markup);
}

function unixNow(): number {
  return Math.floor(Date.now() / 1_000);
}

/** The text of a message: HTML that Telegram takes, and 1 to 4096 characters after parsing. */
function checkText(params: Record<string, unknown>): Refusal | null {
  const raw = textOf(params["text"]);
  let text = raw;
  if (params["parse_mode"] === "HTML") {
    const parsed = parseTelegramHtml(raw);
    if (!parsed.ok) return { code: 400, description: `Bad Request: can't parse entities: ${parsed.reason}` };
    text = parsed.text;
  }
  if (text.trim().length === 0) return { code: 400, description: "Bad Request: message text is empty" };
  if (text.length > textLimit) return { code: 400, description: "Bad Request: message is too long" };
  return null;
}

// Live previews and the received sign (#1383, part A), as the Bot API documents them.

/** The emoji that a bot may react with (ReactionTypeEmoji). */
const reactionEmoji = new Set(
  "❤ 👍 👎 🔥 🥰 👏 😁 🤔 🤯 😱 🤬 😢 🎉 🤩 🤮 💩 🙏 👌 🕊 🤡 🥱 🥴 😍 🐳 ❤‍🔥 🌚 🌭 💯 🤣 ⚡ 🍌 🏆 💔 🤨 😐 🍓 🍾 💋 🖕 😈 😴 😭 🤓 👻 👨‍💻 👀 🎃 🙈 😇 😨 🤝 ✍ 🤗 🫡 🎅 🎄 ☃ 💅 🤪 🗿 🆒 💘 🙉 🦄 😘 💊 🙊 😎 👾 🤷‍♂ 🤷 🤷‍♀ 😡".split(
    " ",
  ),
);

/**
 * sendMessageDraft: a private chat only (a positive id), a draft_id that is not 0, and a text of
 * 0 to 4096 characters after parsing. An empty text shows "Thinking...".
 */
function checkDraft(params: Record<string, unknown>): Refusal | null {
  if (Number(params["chat_id"]) <= 0) return { code: 400, description: "Bad Request: chat not found" };
  const draftId = params["draft_id"];
  if (typeof draftId !== "number" || !Number.isInteger(draftId) || draftId === 0)
    return { code: 400, description: "Bad Request: draft_id must be non-zero" };
  const raw = textOf(params["text"]);
  let text = raw;
  if (params["parse_mode"] === "HTML") {
    const parsed = parseTelegramHtml(raw);
    if (!parsed.ok) return { code: 400, description: `Bad Request: can't parse entities: ${parsed.reason}` };
    text = parsed.text;
  }
  if (text.length > textLimit) return { code: 400, description: "Bad Request: message is too long" };
  return null;
}

/** A bot sets at most one reaction, from the allowed emoji. */
function checkReaction(reaction: unknown): Refusal | null {
  if (!Array.isArray(reaction) || reaction.length > 1)
    return { code: 400, description: "Bad Request: REACTIONS_TOO_MANY" };
  for (const entry of reaction as { type?: unknown; emoji?: unknown }[])
    if (entry.type !== "emoji" || !reactionEmoji.has(textOf(entry.emoji)))
      return { code: 400, description: "Bad Request: REACTION_INVALID" };
  return null;
}

/** Each `callback_data` holds 1 to 64 bytes. */
function checkKeyboard(markup: unknown): Refusal | null {
  if (typeof markup !== "object" || markup === null) return null;
  const refused = checkForceReply(markup);
  if (refused !== null) return refused;
  const rows = (markup as { inline_keyboard?: unknown }).inline_keyboard;
  if (!Array.isArray(rows)) return null;
  for (const row of rows as unknown[]) {
    if (!Array.isArray(row)) continue;
    for (const button of row as { callback_data?: unknown }[]) {
      const shape = checkButton(button);
      if (shape !== null) return shape;
      const data = button.callback_data;
      if (data === undefined) continue;
      const bytes = new TextEncoder().encode(textOf(data)).length;
      if (bytes < 1 || bytes > 64) return { code: 400, description: "Bad Request: BUTTON_DATA_INVALID" };
    }
  }
  return null;
}

/** A topic name holds 1 to 128 characters. */
function checkTopicName(name: unknown): Refusal | null {
  const text = textOf(name);
  return text.length < 1 || text.length > 128 ? { code: 400, description: "Bad Request: TOPIC_NAME_INVALID" } : null;
}

/** At most 100 commands; each name 1 to 32 of a-z, 0-9 and _, each description 1 to 256 characters. */
function checkCommands(commands: unknown): Refusal | null {
  if (!Array.isArray(commands) || commands.length > 100)
    return { code: 400, description: "Bad Request: BOT_COMMANDS_TOO_MUCH" };
  for (const entry of commands as { command?: unknown; description?: unknown }[]) {
    if (!commandPattern.test(textOf(entry.command)))
      return { code: 400, description: "Bad Request: BOT_COMMAND_INVALID" };
    const description = textOf(entry.description);
    if (description.length < 1 || description.length > 256)
      return { code: 400, description: "Bad Request: BOT_COMMAND_DESCRIPTION_INVALID" };
  }
  return null;
}

/**
 * Parses Telegram's HTML as the Bot API does: only its tags, each closed in order, and only the
 * entities `&lt;`, `&gt;`, `&amp;`, `&quot;` and numeric ones. Returns the text after parsing.
 */
export function parseTelegramHtml(html: string): { ok: true; text: string } | { ok: false; reason: string } {
  const open: string[] = [];
  let text = "";
  let index = 0;
  while (index < html.length) {
    const character = html.charAt(index);
    if (character === "<") {
      const end = html.indexOf(">", index);
      if (end === -1) return { ok: false, reason: `unclosed start tag at byte offset ${String(index)}` };
      const tag = html.slice(index + 1, end);
      index = end + 1;
      if (tag.startsWith("/")) {
        const name = tag.slice(1).trim().toLowerCase();
        if (open.pop() !== name) return { ok: false, reason: `unmatched end tag "${name}"` };
        continue;
      }
      const refused = checkStartTag(tag, open);
      if (refused !== null) return { ok: false, reason: refused };
      open.push(tagName(tag));
      continue;
    }
    if (character === ">") return { ok: false, reason: `unexpected ">" at byte offset ${String(index)}` };
    if (character === "&") {
      const entity = /^&(lt|gt|amp|quot|#\d+|#x[\da-f]+);/i.exec(html.slice(index));
      if (entity === null) return { ok: false, reason: `unsupported entity at byte offset ${String(index)}` };
      text += decodeEntity(entity[1] ?? "");
      index += entity[0].length;
      continue;
    }
    text += character;
    index += 1;
  }
  if (open.length > 0)
    return { ok: false, reason: `can't find end tag corresponding to start tag "${open.at(-1) ?? ""}"` };
  return { ok: true, text };
}

function tagName(tag: string): string {
  return (/^[a-z-]+/i.exec(tag.trim())?.[0] ?? "").toLowerCase();
}

/** Null when Telegram takes the start tag where it stands, or the reason it refuses it. */
function checkStartTag(tag: string, open: readonly string[]): string | null {
  const name = tagName(tag);
  const attributes = allowedTags[name];
  if (attributes === undefined) return `unsupported start tag "${name}"`;
  const parent = open.at(-1);
  for (const match of tag.slice(name.length).matchAll(/([a-z-]+)(?:\s*=\s*"([^"]*)")?/gi)) {
    const attribute = (match[1] ?? "").toLowerCase();
    if (!attributes.includes(attribute)) return `unsupported attribute "${attribute}" in tag "${name}"`;
    if (name === "span" && match[2] !== "tg-spoiler") return 'a span needs class="tg-spoiler"';
    if (name === "code" && (parent !== "pre" || !(match[2] ?? "").startsWith("language-")))
      return "a code class needs a pre around it";
  }
  if (parent === "code" || (parent === "pre" && name !== "code")) return `"${name}" inside code`;
  if (name === "a" && open.includes("a")) return "a link inside a link";
  if (name === "blockquote" && open.includes("blockquote")) return "a quote inside a quote";
  return null;
}

function decodeEntity(entity: string): string {
  switch (entity.toLowerCase()) {
    case "lt":
      return "<";
    case "gt":
      return ">";
    case "amp":
      return "&";
    case "quot":
      return '"';
    default:
      return String.fromCodePoint(
        entity.toLowerCase().startsWith("#x") ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10),
      );
  }
}

/** JSON for a call; a multipart form for an upload, with the file recorded as its name and size. */
async function readParams(request: Request): Promise<Record<string, unknown>> {
  if (request.method !== "POST") return {};
  if (!(request.headers.get("content-type") ?? "").startsWith("multipart/")) {
    return (await request.json()) as Record<string, unknown>;
  }
  const params: Record<string, unknown> = {};
  for (const [key, value] of (await request.formData()).entries()) {
    const entry: unknown = value;
    params[key] = entry instanceof File ? { name: entry.name, size: entry.size } : entry;
  }
  return params;
}

/** A parameter as text: a JSON call sends strings and numbers, a multipart form only strings. */
function textOf(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

// --- Bot setup, button styles, copy buttons, the reply box and topic colors (part C of #1383). ---

/** The topic settings of `setMySettings` and `getMe` (Bot API 10.5); the other settings are not used. */
const topicSettingNames = ["has_topics_enabled", "allows_users_to_create_topics", "has_topic_sidebar"] as const;
const descriptionLimit = 512;
const shortDescriptionLimit = 120;
/** The field of each kind of inline button; exactly one of them makes the button's kind. */
const buttonKinds = [
  "url",
  "callback_data",
  "web_app",
  "login_url",
  "switch_inline_query",
  "switch_inline_query_current_chat",
  "switch_inline_query_chosen_chat",
  "copy_text",
  "callback_game",
  "pay",
  "disabled",
];
const buttonStyles = ["danger", "success", "primary"];
const copyLimit = 256;
const topicColors = [0x6fb9f0, 0xffd67e, 0xcb86db, 0x8eee98, 0xff93b2, 0xfb6f5f];
const scopeTypes = [
  "default",
  "all_private_chats",
  "all_group_chats",
  "all_chat_administrators",
  "chat",
  "chat_administrators",
  "chat_member",
];

/** The bot's own settings, texts and command menus, as `setMySettings` and the `setMy…` methods leave them. */
export class FakeBotSetup {
  /** A new bot: topics in the private chat are off until the owner or Eva turns them on. */
  readonly settings: Record<(typeof topicSettingNames)[number], boolean> = {
    has_topics_enabled: false,
    allows_users_to_create_topics: true,
    has_topic_sidebar: false,
  };
  description = "";
  shortDescription = "";
  /** The commands of each scope, by its JSON. */
  readonly menus = new Map<string, unknown>();

  check(method: string, params: Record<string, unknown>): Refusal | null {
    switch (method) {
      case "setMySettings":
        for (const name of topicSettingNames)
          if (params[name] !== undefined && typeof params[name] !== "boolean")
            return { code: 400, description: `Bad Request: field "${name}" must be of type Boolean` };
        return null;
      case "setMyDescription":
        return textOf(params["description"]).length > descriptionLimit
          ? { code: 400, description: "Bad Request: BOT_DESCRIPTION_INVALID" }
          : null;
      case "setMyShortDescription":
        return textOf(params["short_description"]).length > shortDescriptionLimit
          ? { code: 400, description: "Bad Request: BOT_ABOUT_INVALID" }
          : null;
      default:
        return null;
    }
  }

  result(method: string, params: Record<string, unknown>): unknown {
    switch (method) {
      case "setMySettings":
        for (const name of topicSettingNames) if (typeof params[name] === "boolean") this.settings[name] = params[name];
        return true;
      case "setMyDescription":
        this.description = textOf(params["description"]);
        return true;
      case "getMyDescription":
        return { description: this.description };
      case "setMyShortDescription":
        this.shortDescription = textOf(params["short_description"]);
        return true;
      case "getMyShortDescription":
        return { short_description: this.shortDescription };
      case "setMyCommands":
        this.menus.set(JSON.stringify(params["scope"] ?? { type: "default" }), params["commands"]);
        return true;
      default:
        return true;
    }
  }
}

/** A command scope (`BotCommandScope`): one of seven types; a chat scope names its chat. */
function checkScope(scope: unknown): Refusal | null {
  if (scope === undefined) return null;
  const value = scope as { type?: unknown; chat_id?: unknown; user_id?: unknown };
  if (!scopeTypes.includes(textOf(value.type))) return { code: 400, description: "Bad Request: unsupported scope" };
  if (textOf(value.type).startsWith("chat") && value.chat_id === undefined)
    return { code: 400, description: "Bad Request: chat_id not specified" };
  return null;
}

/**
 * An inline button: exactly one kind besides `text`, `icon_custom_emoji_id` and `style`; a style
 * of three; a copy of 1 to 256 characters.
 */
function checkButton(button: Record<string, unknown>): Refusal | null {
  const kinds = buttonKinds.filter((kind) => button[kind] !== undefined);
  if (kinds.length !== 1) return { code: 400, description: "Bad Request: BUTTON_TYPE_INVALID" };
  if (button["style"] !== undefined && !buttonStyles.includes(textOf(button["style"])))
    return { code: 400, description: "Bad Request: BUTTON_STYLE_INVALID" };
  const copy = button["copy_text"];
  if (copy !== undefined) {
    const length = Array.from(textOf((copy as { text?: unknown }).text)).length;
    if (length < 1 || length > copyLimit) return { code: 400, description: "Bad Request: COPY_TEXT_INVALID" };
  }
  return null;
}

/** `force_reply` of an inline keyboard (Bot API 10.3) is a Boolean. */
function checkForceReply(markup: object): Refusal | null {
  const value = (markup as { force_reply?: unknown }).force_reply;
  return value === undefined || typeof value === "boolean"
    ? null
    : { code: 400, description: 'Bad Request: field "force_reply" must be of type Boolean' };
}

/** An edit of an inline keyboard cannot change its `force_reply`. An edit with no keyboard removes it. */
function checkForceReplyEdit(stored: string, markup: unknown): Refusal | null {
  if (markup === undefined || stored === "") return null;
  const before = (JSON.parse(stored) as { force_reply?: unknown }).force_reply === true;
  const after = (markup as { force_reply?: unknown }).force_reply === true;
  return before === after ? null : { code: 400, description: "Bad Request: REPLY_MARKUP_FORCE_REPLY_CHANGED" };
}

/** A topic color is one of six. */
function checkTopicColor(color: unknown): Refusal | null {
  return color === undefined || topicColors.includes(Number(color))
    ? null
    : { code: 400, description: "Bad Request: TOPIC_ICON_COLOR_INVALID" };
}
