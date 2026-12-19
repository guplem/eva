/**
 * The weekly schedule as short text, such as `mon-fri 09:00-17:00`, as the original command line reads and writes
 * it. A window is wall-clock time in the person's zone.
 */
import { EvaError } from "../../shared/errors.ts";
import { DayTime, DayTimeFrame, WeekSchedule, WeeklySchedule } from "./engine/schedule.ts";

const dayNames = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const weekDays = [1, 2, 3, 4, 5, 6, 7];

/**
 * The weekly schedule of the windows in [specs], or null when there is none. A window equal to one of [current]
 * keeps its id, as in the original, so an unchanged window stays the same in the file.
 */
export function parseScheduleWindows(specs: readonly string[], current: WeeklySchedule | null): WeeklySchedule | null {
  if (specs.length === 0) return null;
  const available = [...(current?.list ?? [])];
  const windows = specs.map((spec) => {
    const parsed = parseWindow(spec);
    const index = available.findIndex((window) => sameWindow(window, parsed));
    return index === -1 ? parsed : (available.splice(index, 1)[0] ?? parsed);
  });
  return new WeeklySchedule(windows);
}

/** The text of one window, such as `mon,tue 09:00-17:00`. */
export function scheduleWindowText(window: WeekSchedule): string {
  const days = weekDays.filter((day) => window.isDayIncluded(day)).map((day) => dayNames[day - 1]);
  return `${days.join(",")} ${window.timeFrame.start.toStringFormatted}-${window.timeFrame.end.toStringFormatted}`;
}

function sameWindow(a: WeekSchedule, b: WeekSchedule): boolean {
  return a.timeFrame.equals(b.timeFrame) && weekDays.every((day) => a.isDayIncluded(day) === b.isDayIncluded(day));
}

function parseWindow(spec: string): WeekSchedule {
  const invalid = new EvaError(
    "thing_invalid",
    `The schedule "${spec}" must be "<days> <HH:MM>-<HH:MM>", such as "mon-fri 09:00-17:00". Days: mon to sun, weekdays, weekends, daily.`,
  );
  const parts = spec.trim().toLowerCase().split(/\s+/u);
  if (parts.length !== 2) throw invalid;
  const days = new Set<number>();
  for (const token of (parts[0] ?? "").split(",")) {
    const range = token.split("-");
    const index = (name: string | undefined): number => dayNames.indexOf(name as (typeof dayNames)[number]) + 1;
    if (token === "weekdays") [1, 2, 3, 4, 5].forEach((day) => days.add(day));
    else if (token === "weekends") [6, 7].forEach((day) => days.add(day));
    else if (token === "daily") weekDays.forEach((day) => days.add(day));
    else if (range.length === 2 && index(range[0]) > 0 && index(range[1]) >= index(range[0]))
      for (let day = index(range[0]); day <= index(range[1]); day++) days.add(day);
    else if (index(token) > 0) days.add(index(token));
    else throw invalid;
  }
  const times = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/u.exec(parts[1] ?? "");
  if (times === null) throw invalid;
  const [startHour, startMinute, endHour, endMinute] = times.slice(1).map(Number) as [number, number, number, number];
  if (startHour > 23 || endHour > 23 || startMinute > 59 || endMinute > 59) throw invalid;
  const start = new DayTime(startHour, startMinute);
  const end = new DayTime(endHour, endMinute);
  // The engine counts a moment only strictly between the start and the end.
  if (!end.isAfter(start))
    throw new EvaError("thing_invalid", `The schedule "${spec}": the end time must be after the start time.`);
  return new WeekSchedule(new DayTimeFrame(start, end), {
    monday: days.has(1),
    tuesday: days.has(2),
    wednesday: days.has(3),
    thursday: days.has(4),
    friday: days.has(5),
    saturday: days.has(6),
    sunday: days.has(7),
  });
}
