/** The times of "Remind me later", which archives a chat until then (#1521). The menu item is in ChatReminder.tsx. */
import { clockTime, type Clock } from "../../../../shared/time-format.ts";
import { snoozeEnd } from "../alerts/notification-center.ts";
import { displayFormat } from "../ui/display-format.ts";
import { months } from "./chat-list.ts";

export interface ReminderChoice {
  readonly label: string;
  /** When that is, such as "15:40", or "26 Oct, 09:00" on another day. */
  readonly hint: string;
  readonly at: Date;
}

const minuteMs = 60_000;
const saturday = 6;
const monday = 1;

/** The choices of the menu, the soonest first. A choice of a day means 09:00, as "Remind me tomorrow" of a problem. */
export function reminderChoices(now: Date, clock: Clock | null = displayFormat().clock): ReminderChoice[] {
  const choice = (label: string, at: Date): ReminderChoice => ({ label, hint: hintOf(at, now, clock), at });
  const inMinutes = (minutes: number): Date => new Date(now.getTime() + minutes * minuteMs);
  const days = [
    { label: "Next Saturday", days: daysUntil(saturday, now) },
    { label: "Next Monday", days: daysUntil(monday, now) },
  ]
    // "Tomorrow" already names that day.
    .filter((day) => day.days > 1)
    .sort((first, second) => first.days - second.days);
  return [
    choice("In 30 minutes", inMinutes(30)),
    choice("In 3 hours", inMinutes(3 * 60)),
    choice("In 6 hours", inMinutes(6 * 60)),
    choice("Tomorrow", tomorrowMorning(now)),
    ...days.map((day) =>
      choice(day.label, new Date(now.getFullYear(), now.getMonth(), now.getDate() + day.days, 9, 0)),
    ),
  ];
}

export function tomorrowMorning(now: Date): Date {
  return new Date(snoozeEnd(now));
}

/** From 1 to 7 days: on a Saturday, the next Saturday is a week away. */
function daysUntil(weekday: number, now: Date): number {
  return (weekday - now.getDay() + 7) % 7 || 7;
}

function hintOf(at: Date, now: Date, clock: Clock | null): string {
  const time = clockTime(at.getHours(), at.getMinutes(), clock);
  if (at.toDateString() === now.toDateString()) return time;
  return `${String(at.getDate())} ${months[at.getMonth()] ?? ""}, ${time}`;
}

/** The value of a `datetime-local` field, in the time zone of the device. */
export function dateTimeValue(at: Date): string {
  const two = (value: number): string => String(value).padStart(2, "0");
  const day = `${String(at.getFullYear()).padStart(4, "0")}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `${day}T${two(at.getHours())}:${two(at.getMinutes())}`;
}

/** The time of a `datetime-local` field, or null when it holds none. */
export function timeFromValue(value: string): Date | null {
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** The archived chats that come back at a time, the soonest first, apart from the others in their order. */
export function waitingChats<Chat extends { readonly remindAt: string | null }>(
  chats: readonly Chat[],
): { readonly waiting: Chat[]; readonly others: Chat[] } {
  const timeOf = (chat: Chat): string => chat.remindAt ?? "";
  return {
    waiting: chats
      .filter((chat) => timeOf(chat) !== "")
      .sort((first, second) => timeOf(first).localeCompare(timeOf(second))),
    others: chats.filter((chat) => timeOf(chat) === ""),
  };
}
