/**
 * Watches what Telegram says about the paired chat: a new id when a group becomes a supergroup
 * (`migrate_to_chat_id`), and a 403 when the person blocked the bot or removed it from the group.
 * The bot cannot say either in the chat, so both must reach the web page.
 */
import type { AlertProblem } from "../../core/alerts/alert-center.ts";
import { TelegramError, type TelegramApi, type TelegramUpload } from "./telegram-api.ts";
import type { TelegramMessage } from "./telegram-messages.ts";

/** The two service fields of a message in a group that Telegram moved to a supergroup. */
interface MigrationFields {
  readonly migrate_to_chat_id?: number;
  readonly migrate_from_chat_id?: number;
}

/** The old and the new id of a chat that a service message says moved, or null. */
export function migrationOf(message: TelegramMessage): { readonly from: number; readonly to: number } | null {
  const fields = message as TelegramMessage & MigrationFields;
  // The old group gets `migrate_to_chat_id`; the new supergroup gets `migrate_from_chat_id`.
  if (typeof fields.migrate_to_chat_id === "number") return { from: message.chat.id, to: fields.migrate_to_chat_id };
  if (typeof fields.migrate_from_chat_id === "number")
    return { from: fields.migrate_from_chat_id, to: message.chat.id };
  return null;
}

export interface ChatWatch {
  /** Telegram moved the chat to a new id. */
  readonly moved: (from: number, to: number) => void;
  /** Telegram refused a call to the chat with 403 (a problem), or took one (null). */
  readonly reachable: (chatId: number, problem: AlertProblem | null) => void;
}

/** An API that tells the watch about each call to a chat. It changes no result and no error. */
export function watchedApi(api: TelegramApi, watch: ChatWatch): TelegramApi {
  const observe = async <Result>(
    params: Readonly<Record<string, unknown>>,
    call: () => Promise<Result>,
  ): Promise<Result> => {
    const chatId = typeof params["chat_id"] === "number" ? params["chat_id"] : null;
    try {
      const result = await call();
      if (chatId !== null) watch.reachable(chatId, null);
      return result;
    } catch (error) {
      if (chatId !== null && error instanceof TelegramError) {
        if (error.migrateToChatId !== null) watch.moved(chatId, error.migrateToChatId);
        if (error.code === 403) watch.reachable(chatId, blockedProblem(error));
      }
      throw error;
    }
  };
  return {
    call: <Result>(method: string, params: Readonly<Record<string, unknown>> = {}) =>
      observe(params, () => api.call<Result>(method, params)),
    upload: <Result>(method: string, params: Readonly<Record<string, string | number>>, file: TelegramUpload) =>
      observe(params, () => api.upload<Result>(method, params, file)),
    download: (filePath: string) => api.download(filePath),
  };
}

function blockedProblem(error: TelegramError): AlertProblem {
  return {
    level: "error",
    message: `Telegram does not let Eva write to your chat (${error.description}). If you blocked the bot, open its chat in Telegram and unblock it. If you removed it from your group, add it again.`,
    resolvedMessage: "Eva can write to your Telegram chat again.",
  };
}
