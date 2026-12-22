/** The words and the order of the notification center (#566). The page itself is NotificationCenter.tsx. */
import type { HistoryEntry } from "../../../../core/alerts/notification-history.ts";
import { clockTime, type Clock } from "../../../../shared/time-format.ts";
import { displayFormat } from "../ui/display-format.ts";

// The page is English, so the dates are too, whatever the browser's language.
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** "Today", "Yesterday", or a short date, in the browser's time zone. */
export function dayLabel(at: string, now: Date): string {
  const date = new Date(at);
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return `${weekdays[date.getDay()] ?? ""} ${String(date.getDate())} ${months[date.getMonth()] ?? ""}`;
}

/** The hour and minute, after the day when the day is not today. */
export function timeLabel(at: string, now: Date, clock: Clock | null = displayFormat().clock): string {
  const date = new Date(at);
  const time = clockTime(date.getHours(), date.getMinutes(), clock);
  const day = dayLabel(at, now);
  return day === "Today" ? time : `${day}, ${time}`;
}

/**
 * The two tabs of the center (#1315). A problem has a state: it needs you, or it waits snoozed or
 * dismissed, until its fix or its end. An update only needs a read.
 */
export type CenterTab = "problems" | "updates";

/** Problems when anything needs the person, so a tap on the bell or the home line shows it. */
export function startTab(input: {
  readonly needs: number;
  readonly steps: number;
  readonly offline: boolean;
}): CenterTab {
  return input.needs > 0 || input.steps > 0 || input.offline ? "problems" : "updates";
}

export interface ProblemGroups<Problem> {
  /** Not snoozed, not dismissed: these change Eva's face. */
  readonly needs: Problem[];
  /** Snoozed or dismissed, folded below. */
  readonly setAside: Problem[];
}

/** An older Eva sends no mark: its problem needs the person. */
export function problemGroups<Problem extends { readonly hidden?: boolean }>(
  problems: readonly Problem[],
): ProblemGroups<Problem> {
  return {
    needs: problems.filter((problem) => problem.hidden !== true),
    setAside: problems.filter((problem) => problem.hidden === true),
  };
}

/**
 * The entries of the Updates tab. An open problem's entries stay with the problem. The start and
 * the rise of a problem that ended fold into its solved entry, whose details still list them.
 */
export function updateEntries(entries: readonly HistoryEntry[], openKeys: ReadonlySet<string>): HistoryEntry[] {
  const lastSolved = new Map<string, number>();
  for (const entry of entries)
    if (entry.level === "resolved") lastSolved.set(entry.key, Math.max(entry.seq, lastSolved.get(entry.key) ?? 0));
  return entries.filter((entry) => {
    if (openKeys.has(entry.key)) return false;
    if (entry.level !== "warn" && entry.level !== "error") return true;
    return entry.seq > (lastSolved.get(entry.key) ?? 0);
  });
}

export interface HistoryGroup {
  readonly day: string;
  readonly entries: readonly HistoryEntry[];
}

/** The newest entry first, by `seq` (lesson 83), grouped by day. */
export function historyGroups(entries: readonly HistoryEntry[], now: Date): HistoryGroup[] {
  const kept = [...entries].sort((first, second) => second.seq - first.seq);
  const groups: { day: string; entries: HistoryEntry[] }[] = [];
  for (const entry of kept) {
    const day = dayLabel(entry.at, now);
    const last = groups.at(-1);
    if (last?.day === day) last.entries.push(entry);
    else groups.push({ day, entries: [entry] });
  }
  return groups;
}

/** The end of "Remind me tomorrow": 09:00 the next day, on the device's clock, which is the person's own. */
export function snoozeEnd(now: Date): string {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0).toISOString();
}

/** When a snoozed problem comes back, in words. */
export function snoozeLabel(until: string, now: Date, clock: Clock | null = displayFormat().clock): string {
  const date = new Date(until);
  const time = clockTime(date.getHours(), date.getMinutes(), clock);
  const days = Math.round((startOfDay(date) - startOfDay(now)) / 86_400_000);
  if (days <= 0) return `Back today at ${time}`;
  if (days === 1) return `Back tomorrow at ${time}`;
  const day = `${weekdays[date.getDay()] ?? ""} ${String(date.getDate())} ${months[date.getMonth()] ?? ""}`;
  return `Back on ${day} at ${time}`;
}

/** The reads that the page sent and Eva has not answered yet. A hidden problem's key reads its entries. */
export interface PendingReads {
  readonly seqs: ReadonlySet<number>;
  readonly keys: ReadonlySet<string>;
  readonly all: boolean;
}

/** Marks each entry that a pending read covers, so an older answer does not bring its dot back. */
export function withPendingReads(entries: readonly HistoryEntry[], pending: PendingReads): HistoryEntry[] {
  return entries.map((entry) =>
    !entry.read && (pending.all || pending.seqs.has(entry.seq) || pending.keys.has(entry.key))
      ? { ...entry, read: true }
      : entry,
  );
}
