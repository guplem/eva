/**
 * The buttons of the bot's messages, and the newer markup fields of the Bot API: a button color
 * (`style`, 9.4), a copy button (`copy_text`) and the reply box (`force_reply`, 10.3). An older
 * Telegram that refuses one of them gets the message again without them (`withoutNewMarkup`).
 */
import { TelegramError } from "./telegram-api.ts";

/** Green for a yes that moves on, red for a step that removes or ends something. */
export type ButtonStyle = "success" | "danger" | "primary";

export interface InlineButton {
  readonly text: string;
  readonly callback_data?: string;
  readonly copy_text?: { readonly text: string };
  readonly style?: ButtonStyle;
}

/** Telegram copies 1 to 256 characters. */
const copyLimit = 256;

/** A button that sends `data` to the bot when pressed. */
export function button(text: string, data: string, style?: ButtonStyle): InlineButton {
  return { text, callback_data: data, ...(style === undefined ? {} : { style }) };
}

/** A button that copies `copied` to the clipboard, or null when Telegram cannot copy it. */
export function copyButton(text: string, copied: string): InlineButton | null {
  const length = Array.from(copied).length;
  return length < 1 || length > copyLimit ? null : { text, copy_text: { text: copied } };
}

/** True when the markup uses a field that an older Telegram may refuse. */
export function usesNewMarkup(markup: unknown): boolean {
  return JSON.stringify(markup ?? null) !== JSON.stringify(withoutNewMarkup(markup) ?? null);
}

/**
 * The markup without colors and the reply box, and without copy buttons, which have no other
 * form. Any other value stays as it is.
 */
export function withoutNewMarkup(markup: unknown): unknown {
  if (typeof markup !== "object" || markup === null) return markup;
  const { force_reply: _forceReply, inline_keyboard: rows, ...rest } = markup as Record<string, unknown>;
  if (!Array.isArray(rows)) return { ...rest };
  const plainRows = (rows as unknown[])
    .map((row) =>
      Array.isArray(row)
        ? (row as Record<string, unknown>[])
            .filter((entry) => entry["copy_text"] === undefined)
            .map(({ style: _style, ...plain }) => plain)
        : row,
    )
    .filter((row) => !Array.isArray(row) || row.length > 0);
  return { ...rest, inline_keyboard: plainRows };
}

/**
 * True when Telegram refused a call for its markup. Telegram gives no structured field for this,
 * so its description is the only signal. A refused `callback_data` is no newer field.
 */
export function refusesNewMarkup(error: unknown): boolean {
  if (!(error instanceof TelegramError) || error.code !== 400) return false;
  const description = error.description;
  return /style|copy_text|force_reply|button|markup/i.test(description) && !/BUTTON_DATA_INVALID/i.test(description);
}
