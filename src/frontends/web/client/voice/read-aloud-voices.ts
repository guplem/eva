/**
 * The voice of each language. Each browser keeps its own choice in `localStorage`, as it keeps its cue levels: each
 * device has other voices (#1252).
 */
import { baseLanguage } from "../../../../shared/read-aloud.ts";

/** What the page needs of a `SpeechSynthesisVoice`. */
export interface VoiceInfo {
  /** The voice's `voiceURI`. */
  readonly id: string;
  readonly name: string;
  /** Such as `es-ES`. Some Android browsers write `es_ES`. */
  readonly lang: string;
  readonly local: boolean;
  readonly isDefault: boolean;
}

/** Each language code, such as `es`, with the id of the chosen voice. */
export type ChosenVoices = Readonly<Record<string, string>>;

const storageKey = "eva.readAloud.voices";

/**
 * Words in the names of the better voices of Edge, Safari and Android. Not Chrome's "Google" voices: they come from
 * the network, tell no word, and stop after about 15 seconds.
 */
const betterVoicePattern = /natural|neural|premium|enhanced/i;

/**
 * The voices of a language, the best first: a voice of the asked region, such as `pt-BR`, then a better voice name,
 * then a voice on the device, then the browser's default.
 */
export function voicesOf(voices: readonly VoiceInfo[], language: string): VoiceInfo[] {
  const wanted = baseLanguage(language);
  const sameRegion = (voice: VoiceInfo): boolean =>
    language.includes("-") && voice.lang.replace("_", "-").toLowerCase() === language.toLowerCase();
  const score = (voice: VoiceInfo): number =>
    (sameRegion(voice) ? 4 : 0) +
    (betterVoicePattern.test(voice.name) ? 2 : 0) +
    (voice.local ? 1 : 0) +
    (voice.isDefault ? 0.5 : 0);
  return voices
    .filter((voice) => baseLanguage(voice.lang.replace("_", "-")) === wanted)
    .map((voice, index) => ({ voice, index }))
    .sort((first, second) => score(second.voice) - score(first.voice) || first.index - second.index)
    .map(({ voice }) => voice);
}

/** The chosen voice of a language, or its best voice, or null when the browser has none. */
export function voiceFor(voices: readonly VoiceInfo[], language: string, chosen: ChosenVoices): VoiceInfo | null {
  const candidates = voicesOf(voices, language);
  const id = chosen[baseLanguage(language)];
  return candidates.find((voice) => voice.id === id) ?? candidates[0] ?? null;
}

/** The stored choices, read tolerantly. */
export function chosenVoicesFrom(stored: string | null): ChosenVoices {
  try {
    const parsed: unknown = JSON.parse(stored ?? "{}");
    if (typeof parsed !== "object" || parsed === null) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  } catch {
    return {};
  }
}

export function readChosenVoices(): ChosenVoices {
  try {
    return chosenVoicesFrom(localStorage.getItem(storageKey));
  } catch {
    return {};
  }
}

/** Chooses a voice for a language. Null goes back to the best voice. */
export function saveChosenVoice(language: string, id: string | null): void {
  const { [language]: _old, ...others } = readChosenVoices();
  try {
    localStorage.setItem(storageKey, JSON.stringify(id === null ? others : { ...others, [language]: id }));
  } catch {
    // A private window can refuse storage: the choice then lasts until the page closes.
  }
}
