/**
 * The settings of automatic chat names (#1288). The vault holds them, so every device names chats the same way.
 * The core picks the turns with these functions, and the drawing in Settings shows the same pick.
 */
import { modelAliases, type ModelAlias } from "./engine-port.ts";
import { splitReceivedFiles } from "./received-files.ts";

export interface ChatNameSettings {
  /**
   * Whether a model names the chats. Null: the person chose nothing yet. Then names are on, unless the vault's
   * rules file exists and is empty: before #1288, an empty file turned the names off.
   */
  readonly enabled: boolean | null;
  /** The tier of the naming model. pi maps it to its own model. */
  readonly model: ModelAlias;
  /** Eva asks the model again after every this many turns. 0: only after the first turn. */
  readonly everyTurns: number;
  /** The newest turns that the model reads. */
  readonly lastTurns: number;
  /** The share of the other turns that the model reads, spread over the chat. */
  readonly samplePercent: number;
  /** The most turns of the spread share. */
  readonly sampleMax: number;
  readonly includeFirst: boolean;
  /** Whether the model sees the earlier automatic names of the chat. */
  readonly readEarlierNames: boolean;
}

export const defaultChatNameSettings: ChatNameSettings = {
  enabled: null,
  model: "haiku",
  everyTurns: 10,
  lastTurns: 3,
  samplePercent: 30,
  sampleMax: 15,
  includeFirst: true,
  readEarlierNames: true,
};

/** The highest value that each number field takes. */
export const chatNameLimits = { everyTurns: 100, lastTurns: 50, samplePercent: 100, sampleMax: 50 } as const;

/** The earlier automatic names that a chat keeps for the model. */
export const keptEarlierNames = 5;

/**
 * The saved settings, read tolerantly: each bad value gives its default. A hand edit or a merge of the vault file
 * must not make Eva drop every other vault setting (#1182).
 */
export function chatNameSettingsFrom(value: unknown): ChatNameSettings {
  if (typeof value !== "object" || value === null) return defaultChatNameSettings;
  const saved = value as Record<string, unknown>;
  const enabled = saved["enabled"];
  return {
    // A key of a newer Eva stays, so a save here does not drop it.
    ...saved,
    enabled: typeof enabled === "boolean" || enabled === null ? enabled : defaultChatNameSettings.enabled,
    model: modelAliases.find((alias) => alias === saved["model"]) ?? defaultChatNameSettings.model,
    everyTurns: count(saved["everyTurns"], chatNameLimits.everyTurns) ?? defaultChatNameSettings.everyTurns,
    lastTurns: count(saved["lastTurns"], chatNameLimits.lastTurns) ?? defaultChatNameSettings.lastTurns,
    samplePercent: count(saved["samplePercent"], chatNameLimits.samplePercent) ?? defaultChatNameSettings.samplePercent,
    sampleMax: count(saved["sampleMax"], chatNameLimits.sampleMax) ?? defaultChatNameSettings.sampleMax,
    includeFirst: flag(saved["includeFirst"]) ?? defaultChatNameSettings.includeFirst,
    readEarlierNames: flag(saved["readEarlierNames"]) ?? defaultChatNameSettings.readEarlierNames,
  };
}

/** True when Eva asks the model for a name after this many turns of a branch. */
export function namesAfterTurn(turnCount: number, settings: ChatNameSettings): boolean {
  if (turnCount === 1) return true;
  return turnCount > 1 && settings.everyTurns > 0 && turnCount % settings.everyTurns === 0;
}

/**
 * The indexes of the turns that the model reads, oldest first: the first turn, a share spread evenly over the
 * middle, and the newest turns. When every part is off, the newest turn still says what the chat is about.
 */
export function turnsToRead(turnCount: number, settings: ChatNameSettings): number[] {
  if (turnCount <= 0) return [];
  const picked = new Set<number>();
  if (settings.includeFirst) picked.add(0);
  const lastStart = Math.max(0, turnCount - settings.lastTurns);
  for (let turn = lastStart; turn < turnCount; turn += 1) picked.add(turn);
  const others: number[] = [];
  for (let turn = 0; turn < lastStart; turn += 1) if (!picked.has(turn)) others.push(turn);
  const sampleSize = Math.min(settings.sampleMax, Math.ceil((others.length * settings.samplePercent) / 100));
  for (let index = 0; index < sampleSize; index += 1) {
    // The middle of each equal part, so the sample covers the whole span.
    const turn = others[Math.floor(((index + 0.5) * others.length) / sampleSize)];
    if (turn !== undefined) picked.add(turn);
  }
  if (picked.size === 0) picked.add(turnCount - 1);
  return [...picked].sort((left, right) => left - right);
}

function count(value: unknown, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : null;
}

function flag(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/** The title of a chat before its first message. */
export const defaultChatTitle = "New chat";
const titleLength = 60;

/** A title of at most 60 characters. It counts code points, not UTF-16 units, so a cut never leaves half an emoji. */
export function cutTitle(title: string): string {
  const characters = Array.from(title);
  return characters.length > titleLength ? `${characters.slice(0, titleLength - 1).join("")}…` : title;
}

/** The title that the first line of a message gives, with its spaces collapsed as a rename does. */
export function firstLineTitle(text: string): string {
  // The note of a sent file is for the agent, and its path says nothing of the chat (#1302).
  const firstLine = splitReceivedFiles(text).text.split("\n")[0]?.replace(/\s+/g, " ").trim() ?? "";
  return cutTitle(firstLine) || defaultChatTitle;
}
