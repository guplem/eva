/** Sends messages to Telegram: plain text, Markdown answers, files, and calls that retry after a 429, a 5xx or a network error. */
import type { Logger } from "../../shared/logger.ts";
import { TelegramError, type TelegramApi, type TelegramUpload } from "./telegram-api.ts";
import { cutText, splitForTelegram, telegramMessageLimit, toTelegramParts } from "./telegram-format.ts";
import { threadOf } from "./telegram-messages.ts";
import { refusesNewMarkup, usesNewMarkup, withoutNewMarkup } from "./telegram-buttons.ts";
import { refusesTopicColor, topicColor, type TopicKind } from "./telegram-topic-colors.ts";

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

/** For a send, and for a call that runs once and is worth a wait, such as the command menu. */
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
}

export class TelegramSender {
  private readonly options: TelegramSenderOptions;
  /** True once Telegram refused a newer markup field: buttons then go with no color, copy or reply box. */
  private plainMarkup = false;
  /** True once Telegram refused a topic color. */
  private plainTopics = false;

  constructor(options: TelegramSenderOptions) {
    this.options = options;
  }

  /**
   * Sends Markdown as Telegram HTML, in parts that each fit Telegram's limit. A part that Telegram
   * refuses goes again as plain text (lesson 58). Only the last part can ring the phone.
   */
  async sendAnswer(chatId: number, topicId: number | null, markdown: string, quiet = false): Promise<void> {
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
        text: cutText(text, telegramMessageLimit)[0] ?? "",
        ...(replyMarkup === undefined ? {} : { reply_markup: replyMarkup }),
        ...(quiet ? { disable_notification: true } : {}),
      });
      return sent.message_id;
    } catch (error) {
      this.logFailedCall("sendMessage", error);
      return null;
    }
  }

  /** Plain text of any length, in parts: `send` would cut it at Telegram's limit with no sign. Only the last part can ring. */
  async sendPlain(chatId: number, topicId: number | null, text: string, quiet = false): Promise<void> {
    const parts = splitForTelegram(text, messageLimit);
    for (const [index, part] of parts.entries())
      await this.send(chatId, topicId, part, undefined, quiet || index < parts.length - 1);
  }

  /** Uploads a file. It goes again after a 429, and to the main chat when its topic is gone. */
  async upload(method: string, chatId: number, topicId: number | null, file: TelegramUpload): Promise<void> {
    await this.inTopic(chatId, topicId, (topic) =>
      this.withRetry(() => this.options.api.upload(method, { chat_id: chatId, ...threadOf(topic) }, file), {
        // A network error or a 5xx can come after Telegram took the file: a second try would show it twice.
        ...sendPolicy,
        retryNetworkErrors: false,
      }),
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
      this.withRetry(() => this.options.api.call<Result>(method, wellFormed(sent)), policy);
    if (plain === null) return call(params);
    if (this.plainMarkup) return call(plain);
    try {
      return await call(params);
    } catch (error) {
      if (!refusesNewMarkup(error)) throw error;
      // One refusal turns the new fields off for the process, so no later message fails first.
      this.plainMarkup = true;
      this.logFailedCall(method, error);
      return call(plain);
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
