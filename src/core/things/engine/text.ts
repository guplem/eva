import { dartTrim } from "./dart.ts";

/** Trims [text] and returns null if the result is empty. */
export function trimToNull(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  const result = dartTrim(text);
  return result.length === 0 ? null : result;
}

/** [text] with its first letter (its first UTF-16 code unit, as in Dart) in upper case. */
export function capitalizeFirstLetter(text: string | null): string | null {
  if (text === null) return null;
  if (text.length === 0) return "";
  // Dart keeps a letter whose capital needs more letters, such as "ß"; JavaScript would write "SS".
  const first = text.charAt(0);
  const upper = first.toUpperCase();
  return `${upper.length === 1 ? upper : first}${text.substring(1)}`;
}

/** The display name of a model: [name], else [description], cut to [maxLength]. */
export function formatDisplayName(name: string | null, description: string | null, maxLength: number): string | null {
  let result = capitalizeFirstLetter(trimToNull(name));
  result ??= capitalizeFirstLetter(trimToNull(description));
  if (result !== null && result.length > maxLength) result = `${result.substring(0, maxLength)}...`;
  return result;
}
