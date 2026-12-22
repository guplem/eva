/** Edits of a card: a message with buttons, such as a permission request or a question of the model. */
import { TelegramError } from "./telegram-api.ts";
import type { ButtonPress } from "./telegram-messages.ts";
import type { TelegramSender } from "./telegram-sender.ts";

/** An edit is useless when it comes late, as the answer to a button is. */
const editPolicy = { waitBudgetMs: 30_000 };

/**
 * Edits a card and only logs a failure. The same edit can come twice, for example from two front
 * ends or after a restart. Telegram then refuses it as not modified, and the card already shows it.
 */
export async function editCard(
  sender: TelegramSender,
  method: "editMessageText" | "editMessageReplyMarkup",
  params: Record<string, unknown>,
): Promise<void> {
  try {
    await sender.callWithRetry(method, params, editPolicy);
  } catch (error) {
    if (!isMessageNotModified(error)) sender.logFailedCall(method, error);
  }
}

/** Takes the buttons off a card, so a later press cannot answer a closed request. */
export function removeButtons(sender: TelegramSender, chatId: number, messageId: number): Promise<void> {
  return editCard(sender, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId });
}

/**
 * Takes the buttons off the pressed message, for a button that must act once. Its guard lives in
 * memory, so a tap after Eva is back, such as on Restart, would act again.
 */
export async function removeButtonsOf(sender: TelegramSender, query: ButtonPress): Promise<void> {
  const message = query.message;
  if (message?.message_id !== undefined) await removeButtons(sender, message.chat.id, message.message_id);
}

/** True when the message already shows this edit. Telegram gives no structured field, so its description is the only signal. */
export function isMessageNotModified(error: unknown): boolean {
  return error instanceof TelegramError && error.code === 400 && /message is not modified/i.test(error.description);
}
