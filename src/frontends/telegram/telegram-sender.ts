/** Sends messages to Telegram: plain text, Markdown answers, files, and calls that retry after a 429, a 5xx or a network error. */
import type { Logger } from "../../shared/logger.ts";
import { TelegramError, type TelegramApi, type TelegramUpload } from "./telegram-api.ts";
import { splitForTelegram, splitText, telegramMessageLimit, toTelegramParts } from "./telegram-format.ts";
import { threadOf } from "./telegram-messages.ts";
import { refusesNewMarkup, usesNewMarkup, withoutNewMarkup } from "./telegram-buttons.ts";
import { refusesTopicColor, topicColor, type TopicKind } from "./telegram-topic-colors.ts";
import { needsRich, toRichParts } from "./telegram-rich.ts";

/** A plain text split leaves room under Telegram's limit. An answer splits by its length after the HTML conversion. */
export const messageLimit = 3_500;
/** The longest message that Telegram takes; `send` cuts a longer one. */
export { telegramMessageLimit };
export const firstRetryMs = 1_000;
const sendRetries = 3;
/**
 * The longest total wait across the retries of one call. A send in the poll loop holds the loop:
 * no button, /stop or other chat is read while it waits.
 */
const sendWaitBudgetMs = 120_000;
/** A call that only logs its failure, such as the answer to a button, is useless when it comes late. */
const quietWaitBudgetMs = 30_000;

/** How a call goes again after a failure. */
interface RetryPolicy {
  /** The longest total wait across all retries of the call. */
  readonly waitBudgetMs: number;
  /**
   * False for a call that is not safe to repeat. A timeout is a network error too, and the
   * call may have worked: a second createForumTopic opens a second topic. A 5xx can come after
   * the work too, so this flag covers it.
   */
  readonly retryNetworkErrors?: boolean;
  /** The most retries after the first try; three when not set. */
  readonly maxRetries?: number;
}

/**
 * For a send, and for a call that runs once and is worth a wait, such as the command menu. A send
 * that timed out after Telegram took it shows twice: a lost answer is worse than a repeated one.
 */
export const sendPolicy: RetryPolicy = { waitBudgetMs: sendWaitBudgetMs };
/** For a call that must not run twice, such as createForumTopic: only a 429 goes again. */
export const noRepeatPolicy: RetryPolicy = { waitBudgetMs: sendWaitBudgetMs, retryNetworkErrors: false };
/** For a best-effort call, such as the reply to a failure that may itself be a flood: one try. */
export const noRetryPolicy: RetryPolicy = { waitBudgetMs: 0, maxRetries: 0 };

export interface TelegramSenderOptions {
  readonly api: TelegramApi;
  readonly logger?: Logger;
  /** Waits before a retry; the bot's wait ends early at a stop. */
  readonly sleep: (ms: number) => Promise<void>;
  /**
   * Tells the bot that the person deleted or closed a topic, so it can forget the topic. Returns
   * a line for the main chat that says where the topic's messages go, or null to say nothing.
   */
  readonly topicGone?: (chatId: number, topicId: number) => string | null;
  /** True: answers go as classic messages, never as rich ones (the setting `telegram.classicMessages`). */
  readonly classicMessages?: () => boolean;
}

export class TelegramSender {
  private readonly options: TelegramSenderOptions;
  /** True once Telegram refused a newer markup field: buttons then go with no color or copy button. */
  private plainMarkup = false;
  /** True once Telegram refused a topic color. */
  private plainTopics = false;
  /** The refusals of the method itself since the last rich message that Telegram took. */
  private richRefusals: number;
  /** The refusals of any kind since the last rich message that Telegram took. */
  private richRefusalsInRow: number;
  /** False once Telegram refused the method twice in a row, or any rich message five times in a row: answers then go as classic messages until a restart. */
  private richOn: boolean;

  constructor(options: TelegramSenderOptions) {
    this.options = options;
    this.richRefusals = 0;
    this.richRefusalsInRow = 0;
    this.richOn = true;
  }

  /**
   * Sends an answer: as rich messages when it has a table, a heading or a task list, which the
   * classic HTML shows badly. Any other answer, and every answer when the setting asks for it or
   * Telegram refused rich messages, goes as classic HTML messages, the proven path: a wrong rich
   * render gives no error. Only the last message can ring the phone. False when the Markdown made
   * no message, such as an empty code fence.
   */
  async sendAnswer(chatId: number, topicId: number | null, markdown: string, quiet = false): Promise<boolean> {
    const rich = this.richOn && this.options.classicMessages?.() !== true && needsRich(markdown);
    const rest = rich ? await this.sendRich(chatId, topicId, markdown, quiet) : markdown;
    // A rich answer has a table, a heading or a task list, so it always makes a message.
    if (rest === null) return true;
    return (await this.sendClassic(chatId, topicId, rest, quiet)) || rest !== markdown;
  }

  /**
   * Sends the answer as rich messages. Returns null when it is sent, or the Markdown that is not
   * sent yet when a rich message failed, so that the classic path sends it once.
   */
  private async sendRich(
    chatId: number,
    topicId: number | null,
    markdown: string,
    quiet: boolean,
  ): Promise<string | null> {
    const parts = toRichParts(markdown);
    for (const [index, part] of parts.entries()) {
      const partQuiet = quiet || index < parts.length - 1;
      try {
        await this.inTopic(chatId, topicId, (topic) =>
          this.callWithRetry("sendRichMessage", {
            chat_id: chatId,
            ...threadOf(topic),
            // A lone half of a surrogate pair is no valid UTF-8, and Telegram refuses the whole call.
            rich_message: { markdown: part.rich.toWellFormed() },
            ...(partQuiet ? { disable_notification: true } : {}),
          }),
        );
        this.richRefusals = 0;
        this.richRefusalsInRow = 0;
      } catch (error) {
        // An outage after the retries is no refusal, but the classic path still sends the part.
        if (isRichRefusal(error)) this.countRichRefusal(error);
        else this.logFailedCall("sendRichMessage", error);
        return parts
          .slice(index)
          .map((rest) => rest.markdown)
          .join("\n");
      }
    }
    return null;
  }

  private countRichRefusal(error: TelegramError): void {
    // A blocked chat or a moved group refuses every message, rich or classic.
    if (error.code === 403 || error.migrateToChatId !== null) return;
    this.richRefusalsInRow += 1;
    // A refusal of one answer's content, such as too many blocks, says nothing of the next answer.
    if (refusesRichMethod(error)) this.richRefusals += 1;
    if (this.richRefusals < 2 && this.richRefusalsInRow < 5) return;
    this.richOn = false;
    this.options.logger?.log(
      "warn",
      "Telegram refused rich messages too often. Answers go as classic messages until a restart.",
      { reason: error.description },
    );
  }

  /**
   * Sends Markdown as Telegram HTML, in parts that each fit Telegram's limit. A part that Telegram
   * refuses goes again as plain text (lesson 58). Only the last part can ring the phone. False when
   * the Markdown made no part, such as an empty code fence, so nothing went.
   */
  private async sendClassic(
    chatId: number,
    topicId: number | null,
    markdown: string,
    quiet: boolean,
  ): Promise<boolean> {
    const parts = toTelegramParts(markdown);
    for (const [index, part] of parts.entries()) {
      const partQuiet = quiet || index < parts.length - 1;
      try {
        await this.sendMessage(chatId, topicId, {
          text: part.html,
          parse_mode: "HTML",
          ...(partQuiet ? { disable_notification: true } : {}),
        });
      } catch (error) {
        // Any 400 can come from the HTML: refused entities, or a length that Telegram counts in
        // another way. Plain text loses only the format, never the answer.
        if (isBadRequest(error)) await this.sendPlain(chatId, topicId, part.markdown, partQuiet);
        else this.logFailedCall("sendMessage", error);
      }
    }
    return parts.length > 0;
  }

  /** Sends plain text. Returns the id of the message, or null when Telegram did not take it. */
  async send(
    chatId: number,
    topicId: number | null,
    text: string,
    replyMarkup?: unknown,
    quiet = false,
  ): Promise<number | null> {
    try {
      const sent = await this.sendMessage<{ message_id: number }>(chatId, topicId, {
        text: splitText(text, telegramMessageLimit)[0] ?? "",
        // These texts carry Eva's own addresses. A tailnet address has no preview, and Telegram must not fetch it.
        link_preview_options: { is_disabled: true },
        ...(replyMarkup === undefined ? {} : { reply_markup: replyMarkup }),
        ...(quiet ? { disable_notification: true } : {}),
      });
      return sent.message_id;
    } catch (error) {
      this.logFailedCall("sendMessage", error);
      return null;
    }
  }

  /**
   * Sends one short HTML text, such as a line with a local time. When Telegram refuses the HTML,
   * the plain text goes instead. Returns the id of the message, or null when Telegram did not take it.
   */
  async sendHtml(
    chatId: number,
    topicId: number | null,
    html: string,
    plain: string,
    quiet = false,
  ): Promise<number | null> {
    try {
      const sent = await this.sendMessage<{ message_id: number }>(chatId, topicId, {
        text: html,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        ...(quiet ? { disable_notification: true } : {}),
      });
      return sent.message_id;
    } catch (error) {
      if (isBadRequest(error)) return this.send(chatId, topicId, plain, undefined, quiet);
      this.logFailedCall("sendMessage", error);
      return null;
    }
  }

  /** Plain text of any length, in parts: `send` would cut it at Telegram's limit with no sign. Only the last part can ring. */
  async sendPlain(chatId: number, topicId: number | null, text: string, quiet = false): Promise<void> {
    // Telegram refuses a message with no visible text.
    const parts = splitForTelegram(text, messageLimit).filter((part) => part.trim().length > 0);
    for (const [index, part] of parts.entries())
      await this.send(chatId, topicId, part, undefined, quiet || index < parts.length - 1);
  }

  /** Uploads a file. It goes again after a 429, and to the main chat when its topic is gone. */
  async upload(method: string, chatId: number, topicId: number | null, file: TelegramUpload): Promise<void> {
    await this.inTopic(chatId, topicId, (topic) =>
      this.inMovedChat({ chat_id: chatId, ...threadOf(topic) }, (params) =>
        this.withRetry(() => this.options.api.upload(method, params as Record<string, string | number>, file), {
          // A network error or a 5xx can come after Telegram took the file: a second try would show it twice.
          ...sendPolicy,
          retryNetworkErrors: false,
        }),
      ),
    );
  }

  /** A call that only logs its failure. */
  async quietCall(
    method: string,
    params: Record<string, unknown>,
    policy: RetryPolicy = { waitBudgetMs: quietWaitBudgetMs },
  ): Promise<void> {
    try {
      await this.callWithRetry(method, params, policy);
    } catch (error) {
      this.logFailedCall(method, error);
    }
  }

  /**
   * A call that goes again after a 429, a 5xx or a network error, at most three times, while the
   * waits stay within the policy's budget. Any other error throws at once. Telegram refuses a
   * call before its 429 wait ends, so a retry that would come early gives up instead.
   */
  async callWithRetry<Result>(
    method: string,
    params: Record<string, unknown>,
    policy: RetryPolicy = sendPolicy,
  ): Promise<Result> {
    const markup = params["reply_markup"];
    const plain =
      markup === undefined || !usesNewMarkup(markup) ? null : { ...params, reply_markup: withoutNewMarkup(markup) };
    const call = (sent: Record<string, unknown>): Promise<Result> =>
      this.inMovedChat(sent, (moved) =>
        this.withRetry(() => this.options.api.call<Result>(method, wellFormed(moved)), policy),
      );
    if (plain === null) return call(params);
    if (this.plainMarkup) return call(plain);
    try {
      return await call(params);
    } catch (error) {
      if (!refusesNewMarkup(error)) throw error;
      const result = await call(plain);
      // Only a refusal that the plain markup cures turns the new fields off for the process, so no
      // later message fails first.
      this.plainMarkup = true;
      this.logFailedCall(method, error);
      return result;
    }
  }

  /**
   * Opens a topic with the color of its kind. A Telegram that refuses the color gets the topic
   * again without it, and no later topic has one.
   */
  async createTopic(
    chatId: number,
    name: string,
    kind: TopicKind,
    policy: RetryPolicy = noRetryPolicy,
  ): Promise<{ message_thread_id: number }> {
    const params = { chat_id: chatId, name };
    const call = (sent: Record<string, unknown>): Promise<{ message_thread_id: number }> =>
      this.callWithRetry("createForumTopic", sent, policy);
    if (this.plainTopics) return call(params);
    try {
      return await call({ ...params, icon_color: topicColor(kind) });
    } catch (error) {
      if (!refusesTopicColor(error)) throw error;
      this.plainTopics = true;
      this.logFailedCall("createForumTopic", error);
      return call(params);
    }
  }

  /**
   * Runs a call, and once more at the new id when Telegram says that the group became a supergroup.
   * The chat watch moves the pairing, but this message must still arrive: the plain fallback would
   * fail the same way.
   */
  private async inMovedChat<Result>(
    params: Record<string, unknown>,
    run: (params: Record<string, unknown>) => Promise<Result>,
  ): Promise<Result> {
    try {
      return await run(params);
    } catch (error) {
      const moved = error instanceof TelegramError ? error.migrateToChatId : null;
      if (moved === null || params["chat_id"] === moved) throw error;
      return await run({ ...params, chat_id: moved });
    }
  }

  logFailedCall(method: string, error: unknown): void {
    this.options.logger?.log("warn", "A Telegram call failed.", { method, reason: String(error) });
  }

  private async withRetry<Result>(run: () => Promise<Result>, policy: RetryPolicy): Promise<Result> {
    let waitedMs = 0;
    for (let retry = 0; ; retry += 1) {
      try {
        return await run();
      } catch (error) {
        const waitMs = sendRetryMs(error, retry, policy);
        if (waitMs === null || retry >= (policy.maxRetries ?? sendRetries) || waitedMs + waitMs > policy.waitBudgetMs)
          throw error;
        waitedMs += waitMs;
        await this.options.sleep(waitMs);
      }
    }
  }

  private sendMessage<Result>(
    chatId: number,
    topicId: number | null,
    params: Record<string, unknown>,
  ): Promise<Result> {
    return this.inTopic(chatId, topicId, (topic) =>
      this.callWithRetry<Result>("sendMessage", { chat_id: chatId, ...threadOf(topic), ...params }),
    );
  }

  /**
   * Runs a send in its topic. When the person deleted or closed the topic, the bot forgets it, and
   * the send goes to the main chat, so no message is lost.
   */
  private async inTopic<Result>(
    chatId: number,
    topicId: number | null,
    run: (topicId: number | null) => Promise<Result>,
  ): Promise<Result> {
    try {
      return await run(topicId);
    } catch (error) {
      if (topicId === null || !isTopicGone(error)) throw error;
      const line = this.options.topicGone?.(chatId, topicId) ?? null;
      if (line !== null) await this.send(chatId, null, line, undefined, true);
      return await run(null);
    }
  }
}

/**
 * The wait before a retry of a sending call, or null when a retry cannot help. A 429 waits what
 * Telegram asks for. A network error (code 0) and a 5xx, a short outage of Telegram, wait 1, 2,
 * then 4 seconds.
 */
function sendRetryMs(error: unknown, retry: number, policy: RetryPolicy): number | null {
  if (!(error instanceof TelegramError)) return null;
  if (error.code === 429) return (error.retryAfterSeconds ?? 1) * 1_000;
  const outage = error.code === 0 || error.code >= 500;
  if (outage && policy.retryNetworkErrors !== false) return firstRetryMs * 2 ** retry;
  return null;
}

/** A lone half of a surrogate pair is no valid UTF-8, and Telegram refuses the whole call. */
function wellFormed(params: Record<string, unknown>): Record<string, unknown> {
  const text = params["text"];
  return typeof text === "string" && !text.isWellFormed() ? { ...params, text: text.toWellFormed() } : params;
}

/** A 4xx that is no flood wait: Telegram refused the rich message itself, or the chat. */
function isRichRefusal(error: unknown): error is TelegramError {
  return error instanceof TelegramError && error.code >= 400 && error.code < 500 && error.code !== 429;
}

/**
 * True when Telegram refused the method itself, not the content of one answer: an older Bot API
 * or app. Telegram gives no structured field for this, so the code and the description are the only signal.
 */
function refusesRichMethod(error: TelegramError): boolean {
  return (
    error.code === 404 ||
    error.code === 405 ||
    /method .*(not found|unknown)|unknown method|not supported|not available|not implemented/i.test(error.description)
  );
}

function isBadRequest(error: unknown): boolean {
  return error instanceof TelegramError && error.code === 400;
}

/**
 * True when the topic of a send is gone: the person deleted or closed it. Telegram gives no
 * structured field for this case, so its description is the only signal (lesson 36 allows no better one).
 */
function isTopicGone(error: unknown): boolean {
  return (
    isBadRequest(error) &&
    /message thread not found|TOPIC_CLOSED|TOPIC_DELETED|TOPIC_ID_INVALID/i.test((error as TelegramError).description)
  );
}

/** True when the topic already has the name. As above, the description is Telegram's only signal. */
export function isTopicNotModified(error: unknown): boolean {
  return error instanceof TelegramError && error.code === 400 && error.description.includes("TOPIC_NOT_MODIFIED");
}
