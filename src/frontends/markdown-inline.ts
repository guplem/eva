/**
 * Turns the inline Markdown of one line into HTML: code spans, links, bare URLs, bold, italic and strike.
 * Telegram and the web app both use it, so a reply reads the same on each front end. It
 * escapes all text and adds only its own tags, so its output is safe to put in a page.
 */

const codeSpanPattern = /(`+)(.+?)\1/g;
/** One level of parentheses may sit in the URL, as in a Wikipedia link; the first unmatched ")" ends it. */
const linkPattern = /\[([^\]\n]+)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\)/g;
/** A URL in angle brackets, the CommonMark autolink. */
const autolinkPattern = /<(https?:\/\/[^\s<>\uE000]+)>/g;
/** A bare URL runs to white space; `bareUrlEnd` then gives back the punctuation of the sentence. */
const bareUrlPattern = /(?<![A-Za-z\d])https?:\/\/[^\s<>"`\uE000]+/g;
/** Characters that end a sentence, a quote or emphasis around a URL. Agents also answer in other scripts. */
const trailingPunctuation = ".,:;!?'\"*_~…»›”’。、，！？：；）】」』";
/** A closing bracket stays in the URL only when it closes an opening one there, as in a Wikipedia link. */
const bracketPairs: Readonly<Record<string, string>> = { ")": "(", "]": "[" };
const boldPattern = /\*\*(?=\S)(.+?)(?<=\S)\*\*/g;
const strikePattern = /~~(?=\S)(.+?)(?<=\S)~~/g;
const starItalicPattern = /(?<![\w*])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![\w*])/g;
const underscoreItalicPattern = /(?<![\w_])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![\w_])/g;
/** Code and links are set aside before emphasis runs; the marker is a character no reply carries. */
const heldPattern = /(\d+)/g;

export function inlineHtml(source: string): string {
  const held: string[] = [];
  const hold = (markup: string): string => {
    held.push(markup);
    return `${String(held.length - 1)}`;
  };
  let text = source.replace(codeSpanPattern, (_match, _ticks: string, code: string) =>
    hold(`<code>${escapeHtml(code)}</code>`),
  );
  text = text.replace(linkPattern, (_match, label: string, url: string) => hold(link(url, label)));
  text = text.replace(autolinkPattern, (_match, url: string) => hold(link(url, url)));
  text = text.replace(bareUrlPattern, (match) => {
    const url = match.slice(0, bareUrlEnd(match));
    // "https://." is punctuation after a bare scheme, not a URL.
    if (!/^https?:\/\/[^/?#]/.test(url)) return match;
    return hold(link(url, url)) + match.slice(url.length);
  });
  text = escapeHtml(text);
  text = wrap(text, boldPattern, "b");
  text = wrap(text, strikePattern, "s");
  text = wrap(text, starItalicPattern, "i");
  text = wrap(text, underscoreItalicPattern, "i");
  // A link's label can hold a code span, so a held piece can hold an earlier one. Only an earlier
  // one: a marker that the text itself carries must never point back, or the restore never ends.
  const restore = (markup: string, below: number): string =>
    markup.replace(heldPattern, (match, position: string) => {
      const index = Number(position);
      return index < below ? restore(held[index] ?? "", index) : match;
    });
  return restore(text, held.length);
}

/**
 * Wraps each match of an emphasis pattern in a tag. Marks that overlap, such as `**_a**_`, would
 * cross an earlier tag, and Telegram refuses HTML that does not nest. Such marks stay literal.
 */
function wrap(text: string, pattern: RegExp, tag: string): string {
  return text.replace(pattern, (match, inner: string) => (nests(inner) ? `<${tag}>${inner}</${tag}>` : match));
}

/** True when every tag in the text closes inside it, in order. */
function nests(text: string): boolean {
  const open: string[] = [];
  for (const [, closing, name] of text.matchAll(/<(\/?)([a-z]+)>/g)) {
    if (closing === "") open.push(name ?? "");
    else if (open.pop() !== name) return false;
  }
  return open.length === 0;
}

function link(url: string, label: string): string {
  return `<a href="${escapeAttribute(url)}">${escapeHtml(label)}</a>`;
}

/**
 * The length of the URL without its trailing punctuation. It counts each bracket once and updates
 * the counts as it trims, so a long tail of punctuation costs linear time.
 */
export function bareUrlEnd(url: string): number {
  const counts = new Map<string, number>();
  for (const character of url) counts.set(character, (counts.get(character) ?? 0) + 1);
  let end = url.length;
  for (;;) {
    const last = url.charAt(end - 1);
    const opening = bracketPairs[last];
    const unmatched = opening !== undefined && (counts.get(last) ?? 0) > (counts.get(opening) ?? 0);
    if (!trailingPunctuation.includes(last) && !unmatched) return end;
    counts.set(last, (counts.get(last) ?? 0) - 1);
    end -= 1;
  }
}

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** The text of `escapeHtml` back, which is all the escaping that text outside an attribute gets. */
export function unescapeHtml(text: string): string {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

function escapeAttribute(text: string): string {
  return escapeHtml(text).replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
}
