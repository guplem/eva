/**
 * The settings of read aloud (#1252). The vault holds them, so every device reads at the same speed and with the same engine.
 * The voice stays in each browser: each device has other voices.
 */

/** The speeds that the page offers. */
export const readAloudSpeeds = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export const minReadAloudSpeed = 0.5;
export const maxReadAloudSpeed = 3;

/** `last`: the last message of a turn. `turn`: every message of the turn, in order. */
export const readAloudScopes = ["last", "turn"] as const;
export type ReadAloudScope = (typeof readAloudScopes)[number];

/** When Eva reads a new answer by herself. `voiceNote`: after a message that came from a voice note. */
export const autoReadChoices = ["never", "voiceNote", "always"] as const;
export type AutoRead = (typeof autoReadChoices)[number];

/** `browser`: the voice of each device. `local`: Piper on Eva's computer (#1253). */
export const readAloudEngines = ["browser", "local"] as const;
export type ReadAloudEngine = (typeof readAloudEngines)[number];

/** The languages whose words the page knows, so it can tell them apart. */
export const readAloudLanguages = [
  { code: "en", name: "English", ownName: "English" },
  { code: "es", name: "Spanish", ownName: "Español" },
  { code: "ca", name: "Catalan", ownName: "Català" },
  { code: "fr", name: "French", ownName: "Français" },
  { code: "de", name: "German", ownName: "Deutsch" },
  { code: "it", name: "Italian", ownName: "Italiano" },
  { code: "pt", name: "Portuguese", ownName: "Português" },
  { code: "nl", name: "Dutch", ownName: "Nederlands" },
] as const;

/**
 * The code of a language as a person writes it, such as the answer language "Spanish" or "español", or null when
 * read aloud does not know it.
 */
export function languageCodeOf(written: string | null): string | null {
  const wanted = written?.trim().toLowerCase() ?? "";
  const found = readAloudLanguages.find((language) =>
    [language.code, language.name, language.ownName].some((name) => name.toLowerCase() === wanted),
  );
  return found?.code ?? null;
}

/** `pt-BR` gives `pt`. */
export function baseLanguage(code: string): string {
  return code.split("-")[0]?.toLowerCase() ?? code;
}

export interface ReadAloudSettings {
  readonly speed: number;
  readonly scope: ReadAloudScope;
  readonly autoRead: AutoRead;
  /** Language codes, such as `es`. Empty: Eva's answer language, then the languages of the browser. */
  readonly languages: readonly string[];
  readonly engine: ReadAloudEngine;
}

export const defaultReadAloud: ReadAloudSettings = {
  speed: 1.25,
  scope: "last",
  autoRead: "voiceNote",
  languages: [],
  engine: "local",
};

/** A language code, such as `es` or `pt-BR`. */
const languageCodePattern = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/**
 * The saved settings, read tolerantly: each bad value gives its default. A hand edit or a merge of the vault file
 * must not make Eva drop every other vault setting (#1182).
 */
export function readAloudFrom(value: unknown): ReadAloudSettings {
  if (typeof value !== "object" || value === null) return defaultReadAloud;
  const saved = value as Record<string, unknown>;
  const speed = saved["speed"];
  const languages = Array.isArray(saved["languages"]) ? saved["languages"] : [];
  return {
    // A key of a newer Eva, such as the engine of #1253, stays, so a save here does not drop it.
    ...saved,
    speed:
      typeof speed === "number" && speed >= minReadAloudSpeed && speed <= maxReadAloudSpeed
        ? speed
        : defaultReadAloud.speed,
    scope: oneOf(readAloudScopes, saved["scope"]) ?? defaultReadAloud.scope,
    autoRead: oneOf(autoReadChoices, saved["autoRead"]) ?? defaultReadAloud.autoRead,
    languages: [
      ...new Set(
        languages
          .filter((code): code is string => typeof code === "string")
          .map(usualCode)
          .filter((code) => languageCodePattern.test(code)),
      ),
    ],
    engine: oneOf(readAloudEngines, saved["engine"]) ?? defaultReadAloud.engine,
  };
}

/** `PT-BR` gives `pt-BR`: the language in small letters. */
function usualCode(code: string): string {
  const [language = "", ...region] = code.split("-");
  return [language.toLowerCase(), ...region].join("-");
}

function oneOf<T extends string>(choices: readonly T[], value: unknown): T | null {
  return choices.find((choice) => choice === value) ?? null;
}
