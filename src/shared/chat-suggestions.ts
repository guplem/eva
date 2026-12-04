/**
 * The message suggestions of an empty chat (#1231). The core checks the saved list, and the web app shows it. Five
 * fit on a phone screen above the message box.
 */
export const maxChatSuggestions = 5;

/** The longest text of one suggestion. */
export const maxChatSuggestionLength = 500;

/**
 * The saved list, read tolerantly: each text trimmed, and each bad one left out. A value that is no list gives null,
 * the defaults. A hand edit or a merge of the vault file must not make Eva drop every other vault setting (#1182).
 */
export function chatSuggestionsFrom(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .filter((text): text is string => typeof text === "string")
    .map((text) => text.trim())
    .filter((text) => text !== "" && text.length <= maxChatSuggestionLength)
    .slice(0, maxChatSuggestions);
}
