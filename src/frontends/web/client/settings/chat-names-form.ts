/**
 * The chat names card of Settings (#1288): its form, and the drawing of a sample chat. The drawing uses the
 * same pick of turns as the core, so it shows what Eva really reads.
 */
import {
  chatNameLimits,
  chatNameSettingsFrom,
  namesAfterTurn,
  turnsToRead,
  type ChatNameSettings,
} from "../../../../shared/chat-names.ts";
import type { ModelAlias } from "../../../../shared/engine-port.ts";

/** The numbers stay text while the person types, so an empty field is no zero. */
export interface ChatNamesForm {
  readonly saved: ChatNameSettings;
  readonly enabled: boolean;
  readonly model: ModelAlias;
  readonly everyTurns: string;
  readonly lastTurns: string;
  readonly samplePercent: string;
  readonly sampleMax: string;
  readonly includeFirst: boolean;
  readonly readEarlierNames: boolean;
}

type NumberKey = keyof typeof chatNameLimits;

/** `enabledNow` is what applies when the vault chose nothing yet, as the core reports it. */
export function chatNamesFormOf(saved: ChatNameSettings, enabledNow: boolean): ChatNamesForm {
  return {
    saved,
    enabled: saved.enabled ?? enabledNow,
    model: saved.model,
    everyTurns: String(saved.everyTurns),
    lastTurns: String(saved.lastTurns),
    samplePercent: String(saved.samplePercent),
    sampleMax: String(saved.sampleMax),
    includeFirst: saved.includeFirst,
    readEarlierNames: saved.readEarlierNames,
  };
}

/** The settings to save. A number out of range is cut to its limits, and a field that is no number keeps the saved value. */
export function chatNamesFromForm(form: ChatNamesForm): ChatNameSettings {
  const number = (key: NumberKey): number => {
    const typed = Number.parseInt(form[key], 10);
    return Number.isNaN(typed) ? form.saved[key] : Math.min(chatNameLimits[key], Math.max(0, typed));
  };
  return chatNameSettingsFrom({
    ...form.saved,
    enabled: form.enabled,
    model: form.model,
    everyTurns: number("everyTurns"),
    lastTurns: number("lastTurns"),
    samplePercent: number("samplePercent"),
    sampleMax: number("sampleMax"),
    includeFirst: form.includeFirst,
    readEarlierNames: form.readEarlierNames,
  });
}

/**
 * The settings to send with a save, or null for none. While the vault chose nothing, its rules file decides whether
 * names are on, so new rules also send the switch as the page shows it.
 */
export function chatNamesToSend(
  form: ChatNamesForm,
  saved: ChatNameSettings | null,
  { rulesChanged, vaultChose }: { readonly rulesChanged: boolean; readonly vaultChose: boolean },
): ChatNameSettings | null {
  const settings = chatNamesFromForm(form);
  const changed = JSON.stringify(settings) !== JSON.stringify(saved);
  return changed || (rulesChanged && !vaultChose) ? settings : null;
}

export interface ChatNamesDrawing {
  readonly turnCount: number;
  /** One entry for each turn: true when the model reads it at the last turn. */
  readonly read: readonly boolean[];
  /** The turn numbers after which Eva asks the model, from 1. */
  readonly asks: readonly number[];
  /** The drawing in words, for a screen reader and for a person who reads the text first. */
  readonly summary: string;
}

const sampleTurns = 30;

export function chatNamesDrawing(settings: ChatNameSettings): ChatNamesDrawing {
  const picked = new Set(turnsToRead(sampleTurns, settings));
  const read = Array.from({ length: sampleTurns }, (_, index) => picked.has(index));
  const asks = Array.from({ length: sampleTurns }, (_, index) => index + 1).filter((turn) =>
    namesAfterTurn(turn, settings),
  );
  const turnWord = asks.length === 1 ? "turn" : "turns";
  const summary =
    `Eva asks after ${turnWord} ${listOf(asks.map(String))}. ` +
    `At turn ${String(sampleTurns)}, the model reads ${String(picked.size)} of ${String(sampleTurns)} turns.`;
  return { turnCount: sampleTurns, read, asks, summary };
}

function listOf(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}
