/**
 * The settings of read aloud (#1252). The vault holds them, so every device reads at the same speed.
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

/** The languages whose words the page knows, so it can tell them apart. */
export const readAloudLanguages = [
  { code: "en", name: "English" },
  { code: "es", name: "Spanish" },
  { code: "ca", name: "Catalan" },
  { code: "fr", name: "French" },
  { code: "de", name: "German" },
  { code: "it", name: "Italian" },
  { code: "pt", name: "Portuguese" },
  { code: "nl", name: "Dutch" },
] as const;

export interface ReadAloudSettings {
  readonly speed: number;
  readonly scope: ReadAloudScope;
  readonly autoRead: AutoRead;
  /** Language codes, such as `es`. Empty: the languages of the browser. */
  readonly languages: readonly string[];
}

export const defaultReadAloud: ReadAloudSettings = { speed: 1, scope: "last", autoRead: "never", languages: [] };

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
    speed:
      typeof speed === "number" && speed >= minReadAloudSpeed && speed <= maxReadAloudSpeed
        ? speed
        : defaultReadAloud.speed,
    scope: oneOf(readAloudScopes, saved["scope"]) ?? defaultReadAloud.scope,
    autoRead: oneOf(autoReadChoices, saved["autoRead"]) ?? defaultReadAloud.autoRead,
    languages: [
      ...new Set(
        languages.filter((code): code is string => typeof code === "string" && languageCodePattern.test(code)),
      ),
    ],
  };
}

function oneOf<T extends string>(choices: readonly T[], value: unknown): T | null {
  return choices.find((choice) => choice === value) ?? null;
}
