/**
 * The text of a reading (#1252): its words, its language and its parts. The browser speaks one part at a time, so
 * speech starts at once, and each paragraph can have its own language.
 */
import { languageCodeOf, readAloudLanguages } from "../../../shared/read-aloud.ts";

/** A word, by its place in the text of the reading. */
export interface ReadingWord {
  readonly start: number;
  readonly end: number;
}

/** One utterance: whole sentences of one paragraph, in one language. */
export interface ReadingPart {
  readonly start: number;
  readonly end: number;
  /** A language code, such as `es`. */
  readonly language: string;
  /** The index of the part's first word. */
  readonly firstWord: number;
}

export interface Reading {
  /** The paragraphs, joined by an empty line. */
  readonly text: string;
  readonly words: readonly ReadingWord[];
  readonly parts: readonly ReadingPart[];
}

/** The text that joins two paragraphs. The DOM walk counts the same characters. */
export const paragraphJoint = "\n\n";

/**
 * About 160 characters is one or two sentences: the first part starts fast, and Chrome cuts an utterance after about
 * 15 seconds.
 */
const partLength = 160;

/** Letters and digits, with an inner apostrophe, dot, hyphen or Catalan middle dot: "l'any", "3.5", "col·legi". */
const wordPattern = /[\p{L}\p{M}\p{N}]+(?:['’.·-][\p{L}\p{M}\p{N}]+)*/gu;

/** The end of a sentence: its marks, any closing quote or bracket, then a space or the end. */
const sentenceEndPattern = /[.!?…]+["'”’»)\]]*(?=\s|$)/g;

/** Common short words of each language. Their count tells the languages apart. */
const commonWords: Readonly<Record<string, ReadonlySet<string>>> = {
  en: words(
    "the and is are of to in that it you for with this was have be on not your can will what i my we there here from they at or an has do does but if so as he she me it's don't i'm can't isn't that's i've you're we're doesn't won't",
  ),
  es: words(
    "a o el la los las de que y en un una es está están por para con no su lo se del al como pero más muy también hay ya este esta tu te yo puedes son",
  ),
  ca: words(
    "el la els les de que i un una és està estan per amb no del al com però més molt també hi ja aquest aquesta són ho teu pots seu fer a l d",
  ),
  fr: words(
    "le la les de des du et est un une que qui dans pour avec pas ne sur au ce cette sont vous je il elle nous mais plus très aussi être à l d qu j n c",
  ),
  de: words(
    "der die das und ist sind ein eine nicht mit im in zu den dem von auf für ich du sie es wir auch aber noch wie bei oder",
  ),
  it: words(
    "il lo la gli le di che e è un una per con non sono del della nel anche ma più molto questo questa ho hai ci l d",
  ),
  pt: words(
    "o os a as de que e é um uma para com não em no na do da dos das por mais muito também você está são eu isso este",
  ),
  nl: words("de het een en is zijn van in op dat die niet met voor ik je we ook maar er aan bij nog wat dit"),
};

function words(list: string): ReadonlySet<string> {
  return new Set(list.split(" "));
}

/** Fewer common words than this say nothing: "No errors." is not Spanish. */
const minScore = 2;

/**
 * The chosen language with the most common words in the text, or null when it has fewer than two. A word that n chosen
 * languages share gives each of them 1/n, so "a" and "la" do not make Spanish read as Catalan. A tie goes to the first.
 */
export function detectLanguage(text: string, languages: readonly string[]): string | null {
  const known = languages.map((language) => commonWords[baseLanguage(language)] ?? new Set<string>());
  const isKnown = (word: string): boolean => known.some((list) => list.has(word));
  // "don't" is a word of its own. "l'any" and "d'una" count by their pieces: "l" and "d" are Catalan.
  const found = (text.toLowerCase().replaceAll("’", "'").match(wordPattern) ?? []).flatMap((word) =>
    isKnown(word) ? [word] : word.split("'"),
  );
  const scores = languages.map(() => 0);
  for (const word of found) {
    const holders = known.flatMap((words, index) => (words.has(word) ? [index] : []));
    for (const index of holders) scores[index] = (scores[index] ?? 0) + 1 / holders.length;
  }
  let best: string | null = null;
  let bestScore = minScore - Number.EPSILON;
  languages.forEach((language, index) => {
    const score = scores[index] ?? 0;
    if (score > bestScore) {
      best = language;
      bestScore = score;
    }
  });
  return best;
}

/**
 * The chosen languages. With none chosen: Eva's answer language first, so a phone in English reads a Spanish answer
 * with a Spanish voice, then the known languages of the browser, or English.
 */
export function languagesToRead(
  chosen: readonly string[],
  answerLanguage: string | null,
  browserLanguages: readonly string[],
): readonly string[] {
  if (chosen.length > 0) return chosen;
  const known = new Set<string>(readAloudLanguages.map((language) => language.code));
  const answerCode = languageCodeOf(answerLanguage);
  const found = [
    ...new Set([...(answerCode === null ? [] : [answerCode]), ...browserLanguages.map(baseLanguage)]),
  ].filter((code) => known.has(code));
  return found.length > 0 ? found : ["en"];
}

/** `pt-BR` gives `pt`. */
export function baseLanguage(code: string): string {
  return code.split("-")[0]?.toLowerCase() ?? code;
}

/** The reading of some paragraphs. A paragraph with no known word takes the language of the one before it. */
export function readingOf(paragraphs: readonly string[], languages: readonly string[]): Reading {
  const text = paragraphs.join(paragraphJoint);
  const allWords = [...text.matchAll(wordPattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
  const parts: ReadingPart[] = [];
  let offset = 0;
  let language = languages[0] ?? "en";
  for (const paragraph of paragraphs) {
    language = detectLanguage(paragraph, languages) ?? language;
    for (const [start, end] of partsOfParagraph(paragraph)) {
      const firstWord = allWords.findIndex((word) => word.start >= offset + start);
      const first = allWords[firstWord];
      // A part of marks alone, such as "…", has no word to say.
      if (first === undefined || first.start >= offset + end) continue;
      parts.push({ start: first.start, end: offset + end, language, firstWord });
    }
    offset += paragraph.length + paragraphJoint.length;
  }
  return { text, words: allWords, parts };
}

/** The spans of one paragraph's parts: whole sentences up to `partLength`, or one long sentence cut between words. */
function partsOfParagraph(paragraph: string): (readonly [number, number])[] {
  const sentences: [number, number][] = [];
  let start = 0;
  for (const match of paragraph.matchAll(sentenceEndPattern)) {
    const end = match.index + match[0].length;
    sentences.push([start, end]);
    start = end;
  }
  if (paragraph.slice(start).trim() !== "") sentences.push([start, paragraph.length]);
  const parts: [number, number][] = [];
  for (const sentence of sentences.flatMap((span) => cutLong(paragraph, span))) {
    const last = parts.at(-1);
    if (last !== undefined && sentence[1] - last[0] <= partLength) last[1] = sentence[1];
    else parts.push([sentence[0], sentence[1]]);
  }
  return parts.map(([from, to]) => [from, from + paragraph.slice(from, to).trimEnd().length] as const);
}

/**
 * A sentence longer than a part, cut after the last space before the limit. A word longer than a part, such as a
 * link, stays whole: a cut inside it would drop its end.
 */
function cutLong(paragraph: string, [start, end]: readonly [number, number]): [number, number][] {
  const pieces: [number, number][] = [];
  let from = start;
  while (end - from > partLength) {
    const window = paragraph.slice(from, from + partLength + 1);
    const lastSpace = window.search(/\s\S*$/);
    const nextSpace = paragraph.slice(from + partLength).search(/\s/);
    const cut = lastSpace > 0 ? from + lastSpace + 1 : nextSpace === -1 ? end : from + partLength + nextSpace + 1;
    if (cut >= end) break;
    pieces.push([from, cut]);
    from = cut;
  }
  pieces.push([from, end]);
  return pieces;
}

/** The index of the word at a place in the text, or of the word before it. */
export function wordAt(words: readonly ReadingWord[], place: number): number {
  let low = 0;
  let high = words.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((words[middle]?.start ?? 0) <= place) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}

/** About 15 characters a second at speed 1. The browser tells no length, so the bar shows this estimate. */
const charactersPerSecond = 15;

export function readingTimeMs(characters: number, speed: number): number {
  return Math.round((characters / charactersPerSecond / speed) * 1000);
}
