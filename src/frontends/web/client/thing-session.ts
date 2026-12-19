/**
 * The words and choices of the session card of the home page (#1413), as plain functions, so the card holds no rule
 * of its own. The core sends the session (`session-requests.ts`); these only turn it into text.
 */
import type { SessionCard } from "../../../core/things/session-requests.ts";
import type { ThingCard } from "../../../core/things/thing-requests.ts";
import { durationChoiceOf, importanceChoices } from "./thing-form.ts";

/**
 * How often the card reads the session again while the page shows. An event tells the page of each change on this
 * machine (#1426). A change on another machine comes only with the vault sync, and no event tells the page.
 */
export const sessionRefreshMs = 30_000;

/** A span of minutes in short words, such as `1 h 20 min`. */
export function minutesWords(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (hours === 0) return `${String(rest)} min`;
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
}

/** The time left in the session, counted down from the minutes that the core gave at [readAt]. */
export function minutesLeft(card: SessionCard, readAt: number, nowMs: number): number {
  return Math.max(0, card.remainingMinutes - Math.floor((nowMs - readAt) / 60_000));
}

/** The wall-clock time of a date of the core, such as `18:30`. The core writes it in the person's zone. */
export const clockOf = (date: string): string => date.slice(11, 16);

/** How long the Thing has been active, such as `Active for 12 min`. */
export function activeWords(since: string | null, nowMs: number): string {
  if (since === null) return "Active";
  const minutes = Math.floor((nowMs - Date.parse(since)) / 60_000);
  return minutes < 1 ? "Active now" : `Active for ${minutesWords(minutes)}`;
}

/** The facts of a Thing in one line: its folder, its importance and its expected duration. */
export function thingFacts(thing: ThingCard): readonly string[] {
  const level = importanceChoices.find((choice) => choice.value === thing.importance)?.label ?? null;
  const time = durationChoiceOf(thing.durationMinMinutes, thing.durationMaxMinutes)?.label ?? null;
  return [folderName(thing.folder), level, time].filter((part): part is string => part !== null);
}

/** The last part of a folder of the vault, without the date of a project, such as `example-app`. */
export function folderName(folder: string): string {
  const last =
    folder
      .split("/")
      .filter((part) => part !== "")
      .pop() ?? folder;
  return last.replace(/^\d{4}-\d{2}-\d{2}(?:-\d{4})?-/u, "");
}

/** Why no Thing is active now, in plain words, with what the person can do. */
export function noActiveWords(card: SessionCard): string {
  if (!card.running) return "No session runs now.";
  if (card.next.reason === "picked") return "No Thing is active. Ask for one.";
  if (card.next.heldBack.length === 0)
    return "Nothing can be done now. Add a Thing, or change the session. If it is right, rest.";
  return `Nothing can be done now. ${heldBackWords(card)}`;
}

/** The Things that only an unmet Need holds back, as one sentence. */
export function heldBackWords(card: SessionCard): string {
  const names = card.next.heldBack.map((thing) => `“${thing.name ?? folderName(thing.path)}”`);
  if (names.length === 0) return "";
  const list =
    names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${String(names.length - 3)} more` : names.join(", ");
  return names.length === 1
    ? `${list} waits for a Need that is not met. Mark your Needs again to make it ready.`
    : `${list} wait for a Need that is not met. Mark your Needs again to make them ready.`;
}

/** The Needs that are not met, from the Needs that the person marks as met. */
export function unmetOf(card: SessionCard, met: readonly string[]): string[] {
  return card.needs.map((need) => need.name).filter((name) => !met.includes(name));
}

/** The Needs that are met now: every Need of the list that the session does not mark as not met. */
export function metOf(card: SessionCard): string[] {
  const unmet = card.unmetNeeds.map((name) => name.trim().toLowerCase());
  return card.needs.map((need) => need.name).filter((name) => !unmet.includes(name.trim().toLowerCase()));
}

/** The choices of the minimum importance: the importance levels of the engine, from 0 to 1. */
export const minimumChoices = [
  { value: "negligible", label: "Any", importance: 0 },
  { value: "desirable", label: "Desirable", importance: 1 / 3 },
  { value: "mandatory", label: "Mandatory", importance: 2 / 3 },
  { value: "critical", label: "Critical", importance: 1 },
] as const;

export type MinimumChoice = (typeof minimumChoices)[number]["value"];

/** The highest level at or below [minimum]. A minimum that a chat set between two levels shows the lower one. */
export function minimumChoiceOf(minimum: number): MinimumChoice {
  return [...minimumChoices].reverse().find((choice) => choice.importance <= minimum + 1e-9)?.value ?? "negligible";
}

export const importanceOfChoice = (choice: MinimumChoice): number =>
  minimumChoices.find((each) => each.value === choice)?.importance ?? 0;
