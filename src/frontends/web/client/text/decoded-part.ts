/**
 * One part of an address, or null for a bad `%` escape, such as in a link that a message cut.
 * The caller then opens the page above: an error while React draws would leave an empty screen.
 */
export function decodedPart(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}
