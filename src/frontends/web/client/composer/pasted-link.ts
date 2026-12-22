/** A link pasted over selected text in the message box (issue 1228). */

const webLink = /^https?:\/\/\S+$/i;

/**
 * The Markdown link that replaces the selection, or null when the paste stays a normal paste.
 * A selection with a line break or a square bracket would make a broken link, so it gives none.
 */
export function markdownLink(selected: string, pasted: string): string | null {
  const link = pasted.trim();
  const text = selected.trim();
  if (!webLink.test(link) || !URL.canParse(link)) return null;
  if (text === "" || webLink.test(text) || /[\r\n[\]]/.test(text)) return null;
  // Double-click selects the space after a word on some systems. That space stays outside the link.
  const before = selected.slice(0, selected.indexOf(text));
  const after = selected.slice(before.length + text.length);
  // A ")" in the link would end the Markdown link early.
  const target = link.replaceAll("(", "%28").replaceAll(")", "%29");
  return `${before}[${text}](${target})${after}`;
}
