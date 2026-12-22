/** The days of a `Life/` entity in words: a day, a day to act by, an age and a length of time. */
import { daysBefore, months } from "../sessions/chat-list.ts";
import { countOf } from "../projects/project-format.ts";
import { dayOf, textOf, type PartialDay } from "../../../../shared/case-rules.ts";

export function monthWords(day: PartialDay): string {
  return day.month === null ? String(day.year) : `${months[day.month - 1] ?? ""} ${String(day.year)}`;
}

/** "1 Jun 2026", "Sep 2024" or "2024", in the fixed English of the chat list. Any other text stays as written. */
export function dayWords(text: string): string {
  const day = dayOf(text.trim());
  if (day === null) return text;
  return day.day === null ? monthWords(day) : `${String(day.day)} ${monthWords(day)}`;
}

/** The tone of a pill: the state colours of `styles/ui-tokens.css`, with `failed` for the `--bad` colour. */
export type LifeTone = "ok" | "warn" | "idle" | "live" | "failed";

/** A day to act by, with words that say its state, so the colour is never the only signal. */
export interface DayState {
  readonly raw: string;
  readonly text: string;
  readonly words: string;
  readonly tone: LifeTone;
  readonly overdue: boolean;
}

interface DayWording {
  readonly word: string;
  /** Up to this many days away, the day is near and takes the warn colour. */
  readonly soonDays: number;
  readonly past: (days: number) => string;
  /** The colour of a passed day. */
  readonly pastTone: LifeTone;
}

export const dueWording: DayWording = {
  word: "Due",
  soonDays: 7,
  past: (days) => `Overdue by ${countOf(days, "day")}`,
  pastTone: "warn",
};
export const deadlineWording: DayWording = {
  word: "Deadline",
  soonDays: 14,
  past: () => "Deadline passed",
  pastTone: "failed",
};

/**
 * The state of a day at `now`. A late step still waits for the person, so it takes `--warn`. A
 * passed deadline lost something, so it takes `--bad`. A month or a year alone has no day to pass.
 */
export function dayState(value: unknown, now: Date, wording: DayWording): DayState | null {
  const raw = textOf(value);
  if (raw === null) return null;
  const text = dayWords(raw);
  const day = dayOf(raw);
  if (day === null || !isWhole(day)) {
    return { raw, text, words: `${wording.word} ${text}`, tone: "idle", overdue: false };
  }
  const days = -daysBefore(new Date(day.year, (day.month ?? 1) - 1, day.day ?? 1), now);
  if (days < 0) return { raw, text, words: wording.past(-days), tone: wording.pastTone, overdue: true };
  const words =
    days === 0
      ? `${wording.word} today`
      : days === 1
        ? `${wording.word} tomorrow`
        : days <= wording.soonDays
          ? `${wording.word} in ${String(days)} days`
          : `${wording.word} ${text}`;
  return { raw, text, words, tone: days <= wording.soonDays ? "warn" : "idle", overdue: false };
}

// Lengths of time

/** Whole months from one day to another. A missing month or day counts as the first. */
export function monthsBetween(from: PartialDay, to: PartialDay): number {
  const months = (to.year - from.year) * 12 + ((to.month ?? 1) - (from.month ?? 1));
  return (to.day ?? 1) < (from.day ?? 1) ? months - 1 : months;
}

export function todayOf(now: Date): PartialDay {
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

function isWhole(day: PartialDay): boolean {
  return day.month !== null && day.day !== null;
}

/** "6 years old", "5 months old", or "About 6 years old" when a date has only its year. */
export function ageWords(from: PartialDay, to: PartialDay, lived: boolean): string | null {
  if (!isWhole(from) || !isWhole(to)) {
    const years = to.year - from.year;
    if (years < 0) return null;
    if (years === 0) return lived ? "Lived under a year" : `Born in ${String(from.year)}`;
    return lived ? `Lived about ${countOf(years, "year")}` : `About ${countOf(years, "year")} old`;
  }
  const total = monthsBetween(from, to);
  if (total < 0) return null;
  const span = total >= 12 ? countOf(Math.floor(total / 12), "year") : total > 0 ? countOf(total, "month") : null;
  if (lived) return `Lived ${span ?? "under a month"}`;
  return span === null ? "Under a month old" : `${span} old`;
}

/** "2 years 3 months", "1 year", "4 months" or "Under a month". */
export function lengthWords(totalMonths: number): string {
  const years = Math.floor(totalMonths / 12);
  const rest = totalMonths % 12;
  const parts = [years > 0 ? countOf(years, "year") : "", rest > 0 ? countOf(rest, "month") : ""].filter(
    (part) => part !== "",
  );
  return parts.length === 0 ? "Under a month" : parts.join(" ");
}

/** The day after the last day of a period, so a period that ends on 30 June counts June. */
export function dayAfter(day: PartialDay): PartialDay {
  if (day.month === null) return { year: day.year + 1, month: 1, day: 1 };
  if (day.day === null)
    return day.month === 12 ? { year: day.year + 1, month: 1, day: 1 } : { ...day, month: day.month + 1, day: 1 };
  const next = new Date(day.year, day.month - 1, day.day + 1);
  return { year: next.getFullYear(), month: next.getMonth() + 1, day: next.getDate() };
}
