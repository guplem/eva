/**
 * Times in Telegram texts as `date_time` entities (Bot API 9.5): the app shows each one in the
 * phone's own time zone and language. The text inside the tag is what an older app shows instead.
 */
import type { Clock } from "../../shared/time-format.ts";
import { usageLimitParts, type UsageLimit } from "../../shared/usage-limit.ts";
import { escapeHtml } from "../markdown-inline.ts";

/** Telegram's format letters: `w` the weekday, `d` the short date, `D` the long date, `t` the short time. */
export type TimeFormat = "t" | "wDt";

/** A time as HTML for Telegram. `fallback` is the text of today, which an older app shows. */
export function localTimeHtml(at: Date, format: TimeFormat, fallback: string): string {
  return `<tg-time unix="${String(Math.floor(at.getTime() / 1_000))}" format="${format}">${escapeHtml(fallback)}</tg-time>`;
}

/** The usage limit line as HTML, with its reset time in the phone's time zone. */
export function usageLimitHtml(limit: UsageLimit, now: Date, timeZone?: string, clock: Clock | null = null): string {
  const { state, reset } = usageLimitParts(limit, now, timeZone, clock);
  if (reset === null) return escapeHtml(state);
  // "at 14:00" today, "on Monday 15 December at 14:00" on another day: the tag holds all but the first word.
  const word = reset.today ? "at" : "on";
  const time = localTimeHtml(reset.at, reset.today ? "t" : "wDt", reset.text.slice(word.length + 1));
  return `${escapeHtml(state)} It resets ${word} ${time}.`;
}
