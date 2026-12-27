/**
 * The words of each field of a Thing, for its page to read (#1570). `thing-form.ts` holds the words of its state and
 * the texts of its form.
 */
import type { ThingCard, ThingDetails } from "../../../../core/things/thing-requests.ts";
import { importanceBucketOf } from "../../../../core/things/thing-search.ts";
import { slotTime, type Clock } from "../../../../shared/time-format.ts";
import { dateText } from "../projects/front-matter-facts.ts";
import { dayChoices, daysLeftWords, importanceChoices, minutesWords, waitUnits, windowOf } from "./thing-form.ts";

const joined = (words: readonly string[]): string =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;

/** A date of the core, such as `30 Jun 2099, 18:30`. It comes in the person's zone, so its wall clock shows as it is. */
export const momentWords = (date: string, clock: Clock | null): string =>
  dateText(date.slice(0, 16), { locale: "en-GB", clock });

export function durationWords(thing: ThingCard): string {
  const { durationMinMinutes: min, durationMaxMinutes: max } = thing;
  if (min === max) return minutesWords(max);
  return min === 0 ? `Up to ${minutesWords(max)}` : `${minutesWords(min)} to ${minutesWords(max)}`;
}

/** The level of the importance. A number that is no level shows after the level that holds it. */
export function importanceWords({ importance }: ThingCard): string {
  const labelOf = (level: string): string => importanceChoices.find((choice) => choice.value === level)?.label ?? level;
  return typeof importance === "number"
    ? `${labelOf(importanceBucketOf(importance))} (${String(importance)})`
    : labelOf(importance);
}

export function frequencyWords(thing: ThingCard): string {
  const { repetitions, repetitionsUnit: unit, wait, waitUnit } = thing;
  if (unit === "total" && repetitions === 1) return "Once";
  const times = repetitions === 1 ? "Once" : `${String(repetitions)} times`;
  // The engine reads no count with this unit.
  const often =
    unit === "anyTime" ? "As often as you like" : unit === "total" ? `${times} in total` : `${times} each ${unit}`;
  const waits = waitUnits.some((choice) => choice.value === waitUnit) && wait > 0;
  return waits ? `${often}, with a wait of ${String(wait)} ${waitUnit}${wait === 1 ? "" : "s"} after each time` : often;
}

/** A window of the weekly schedule, such as `Mon to Fri, 09:00 to 17:00`. */
export function windowWords(text: string, clock: Clock | null): string {
  const window = windowOf(text);
  return `${daysWords(window.days)}, ${slotTime(window.start, clock)} to ${slotTime(window.end, clock)}`;
}

/** Three days in a row or more read as a span. A file written by hand can name no day: the Thing then waits forever. */
function daysWords(days: readonly string[]): string {
  if (days.length === 0) return "No day";
  if (days.length === dayChoices.length) return "Every day";
  const runs: string[][] = [];
  let open = false;
  for (const { value, label } of dayChoices) {
    const chosen = days.includes(value);
    if (chosen && open) runs.at(-1)?.push(label);
    else if (chosen) runs.push([label]);
    open = chosen;
  }
  return joined(runs.flatMap((run) => (run.length < 3 ? run : [`${run[0] ?? ""} to ${run.at(-1) ?? ""}`])));
}

/** When the Thing can be done: its start and each window. With none, it says "At any time". */
export function whenWords(thing: ThingCard, clock: Clock | null): string[] {
  const lines = [
    ...(thing.startDate === null ? [] : [`From ${momentWords(thing.startDate, clock)}`]),
    ...thing.weeklySchedule.map((window) => windowWords(window, clock)),
  ];
  return lines.length === 0 ? ["At any time"] : lines;
}

export interface FinishWords {
  /** The date is a deadline only with a total of times. With a rhythm, the Thing stops coming back then. */
  readonly label: "Finish by" | "Repeats until";
  readonly date: string;
  /** The days left, or null for a Thing that is done or deleted: nothing is late any more. */
  readonly left: string | null;
  readonly late: boolean;
}

export function finishWords(
  thing: ThingCard,
  at: { readonly now: Date; readonly zone: string; readonly clock: Clock | null },
): FinishWords | null {
  if (thing.finishDate === null) return null;
  const label = thing.repetitionsUnit === "total" ? "Finish by" : "Repeats until";
  const date = momentWords(thing.finishDate, at.clock);
  if (thing.deleted || thing.completion === "fullyFinished") return { label, date, left: null, late: false };
  // The Swedish form of a date is `YYYY-MM-DD`.
  const today = Date.parse(at.now.toLocaleDateString("sv-SE", { timeZone: at.zone }));
  const days = Math.round((Date.parse(thing.finishDate.slice(0, 10)) - today) / 86_400_000);
  if (label === "Finish by" || days > 0) return { label, date, left: daysLeftWords(days), late: days < 0 };
  return { label, date, left: days === 0 ? "Ends today" : "Ended", late: false };
}

/** The state of a Thing to do first. "For good" is the choice of the form for a Thing that repeats. */
export function firstWords(dependency: ThingDetails["thing"]["dependencies"][number]): {
  readonly text: string;
  readonly tone: "ok" | "warn" | "idle";
} {
  // The engine takes an erased Thing as done, so that it blocks nothing.
  if (dependency.path === null) return { text: "No longer exists", tone: "idle" };
  const forGood = dependency.completionCriteria === "fullyFinished" ? " for good" : "";
  return dependency.completed
    ? { text: `Done${forGood}`, tone: "ok" }
    : { text: `Not done${forGood} yet`, tone: "warn" };
}

/** The completions with the newest first. A file written by hand can hold them in any order. */
export const newestFirst = (dates: readonly string[]): string[] =>
  dates.toSorted((a, b) => Date.parse(b) - Date.parse(a));
