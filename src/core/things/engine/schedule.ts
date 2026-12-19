/** The weekly schedule of a Thing: `DayTime`, `DayTimeFrame`, `WeekSchedule` and `WeeklySchedule` of the original. */
import { warning, warningIf } from "./core-log.ts";
import { dartTrim } from "./dart.ts";
import { duration, ZonedDate, type Duration } from "./zoned-date.ts";

// Dart's `int.parse`: an optional sign, then digits or "0x" and hexadecimal digits, with spaces around. Any other text fails.
function parseDartInt(text: string): number {
  const match = /^([+-]?)(?:0x([0-9a-f]+)|(\d+))$/iu.exec(dartTrim(text));
  if (match === null) throw new Error(`Invalid number: ${text}`);
  const value = match[2] === undefined ? Number(match[3]) : Number.parseInt(match[2], 16);
  return (match[1] === "-" ? -value : value) + 0;
}

/** A time of day (hour and minute) with no date. */
export class DayTime {
  constructor(
    readonly hour: number,
    readonly minute: number,
  ) {}

  static fromDateTime(date: ZonedDate): DayTime {
    return new DayTime(date.hour, date.minute);
  }

  /** Parses the stored "HH:MM" form. */
  static parse(text: string): DayTime {
    const parts = text.split(":");
    return new DayTime(parseDartInt(parts[0] ?? ""), parseDartInt(parts[1] ?? ""));
  }

  isAfter(other: DayTime): boolean {
    return this.hour > other.hour || (this.hour === other.hour && this.minute > other.minute);
  }

  isBefore(other: DayTime): boolean {
    return this.hour < other.hour || (this.hour === other.hour && this.minute < other.minute);
  }

  /** The stored "HH:MM" form. */
  get toStringFormatted(): string {
    return `${String(this.hour).padStart(2, "0")}:${String(this.minute).padStart(2, "0")}`;
  }

  /** This time of day on the date of [date] (default: the Unix epoch day in UTC), in the zone of [date]. */
  asDateTime(date: ZonedDate = ZonedDate.fromMicroseconds(0, "UTC")): ZonedDate {
    return date.atSameZone(date.year, date.month, date.day, this.hour, this.minute);
  }

  equals(other: DayTime): boolean {
    return other.hour === this.hour && other.minute === this.minute;
  }
}

export class DayTimeFrame {
  constructor(
    readonly start: DayTime,
    readonly end: DayTime,
  ) {}

  isInRange(date: ZonedDate): boolean {
    const time = DayTime.fromDateTime(date);
    return time.isAfter(this.start) && time.isBefore(this.end);
  }

  isBeforeStart(date: ZonedDate): boolean {
    return DayTime.fromDateTime(date).isBefore(this.start);
  }

  isAfterStart(date: ZonedDate): boolean {
    return DayTime.fromDateTime(date).isAfter(this.start);
  }

  isBeforeEnd(date: ZonedDate): boolean {
    return DayTime.fromDateTime(date).isBefore(this.end);
  }

  isAfterEnd(date: ZonedDate): boolean {
    return DayTime.fromDateTime(date).isAfter(this.end);
  }

  // From the fields, not from two dates: a date would need a zone, and a time of day has none.
  get duration(): Duration {
    return duration({ hours: this.end.hour - this.start.hour, minutes: this.end.minute - this.start.minute });
  }

  equals(other: DayTimeFrame): boolean {
    return this.start.equals(other.start) && this.end.equals(other.end);
  }
}

export interface WeekDays {
  readonly monday: boolean;
  readonly tuesday: boolean;
  readonly wednesday: boolean;
  readonly thursday: boolean;
  readonly friday: boolean;
  readonly saturday: boolean;
  readonly sunday: boolean;
}

const dayNames = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

/** One window of the weekly schedule: a time frame on some days of the week. */
export class WeekSchedule implements WeekDays {
  readonly monday: boolean;
  readonly tuesday: boolean;
  readonly wednesday: boolean;
  readonly thursday: boolean;
  readonly friday: boolean;
  readonly saturday: boolean;
  readonly sunday: boolean;

  /** The original makes a time-based id when none is given. A caller that needs a fixed id passes it. */
  constructor(
    readonly timeFrame: DayTimeFrame,
    days: Partial<WeekDays> = {},
    readonly id: string = crypto.randomUUID(),
  ) {
    this.monday = days.monday ?? false;
    this.tuesday = days.tuesday ?? false;
    this.wednesday = days.wednesday ?? false;
    this.thursday = days.thursday ?? false;
    this.friday = days.friday ?? false;
    this.saturday = days.saturday ?? false;
    this.sunday = days.sunday ?? false;
  }

  // `only` in the original: ESLint refuses a call named `.only` in a test, because it skips the other tests.
  static onlyDay(timeFrame: DayTimeFrame, day: number, id?: string): WeekSchedule {
    return new WeekSchedule(
      timeFrame,
      Object.fromEntries(dayNames.map((name, index) => [name, day === index + 1])),
      id,
    );
  }

  static allDays(timeFrame: DayTimeFrame, id?: string): WeekSchedule {
    return new WeekSchedule(timeFrame, Object.fromEntries(dayNames.map((name) => [name, true])), id);
  }

  static noDays(timeFrame: DayTimeFrame, id?: string): WeekSchedule {
    return new WeekSchedule(timeFrame, {}, id);
  }

  static weekdays(timeFrame: DayTimeFrame, id?: string): WeekSchedule {
    return new WeekSchedule(
      timeFrame,
      { monday: true, tuesday: true, wednesday: true, thursday: true, friday: true },
      id,
    );
  }

  static weekends(timeFrame: DayTimeFrame, id?: string): WeekSchedule {
    return new WeekSchedule(timeFrame, { saturday: true, sunday: true }, id);
  }

  copyWith(changes: { readonly timeFrame?: DayTimeFrame; readonly id?: string } & Partial<WeekDays>): WeekSchedule {
    return new WeekSchedule(
      changes.timeFrame ?? this.timeFrame,
      Object.fromEntries(dayNames.map((name) => [name, changes[name] ?? this[name]])),
      changes.id ?? this.id,
    );
  }

  isDayIncluded(day: number): boolean {
    const name = dayNames[day - 1];
    if (name === undefined) {
      warning(`Unnexpected weekday number: ${String(day)}`);
      return false;
    }
    return this[name];
  }

  isDayExcluded(day: number): boolean {
    return !this.isDayIncluded(day);
  }

  isDayOfDateIncluded(date: ZonedDate): boolean {
    return this.isDayIncluded(date.weekday);
  }

  isDayOfDateExcluded(date: ZonedDate): boolean {
    return !this.isDayOfDateIncluded(date);
  }

  getWithSwitchedDay(tapped: number): WeekSchedule {
    const name = dayNames[tapped - 1];
    if (name === undefined) return this;
    return this.copyWith({ [name]: !this[name] });
  }

  /** The next moment in the schedule from [date]. */
  getNextDateIncluded(date: ZonedDate): ZonedDate {
    let found: ZonedDate | null = null;
    for (let i = 0; i < 7; i++) {
      // Calendar days, not 24-hour steps: a day of a daylight-saving change has 23 or 25 hours.
      const nextDate = date.atSameZone(date.year, date.month, date.day + i);
      if (this.isDayOfDateIncluded(nextDate)) {
        if (i === 0 && this.timeFrame.start.isBefore(DayTime.fromDateTime(date))) {
          if (this.timeFrame.end.isAfter(DayTime.fromDateTime(date))) {
            found = date;
            break;
          } else {
            continue;
          }
        } else {
          found = nextDate.copyWithSameZone({
            hour: this.timeFrame.start.hour,
            minute: this.timeFrame.start.minute,
            second: 0,
            millisecond: 0,
            microsecond: 0,
          });
        }
        break;
      }
    }
    return found ?? date;
  }

  /** The next start of the schedule after [date]. */
  getNextStartDate(date: ZonedDate): ZonedDate {
    return this.#nextBoundary(date, this.timeFrame.start, "start");
  }

  /** The next end of the schedule after [date]. */
  getNextEndDate(date: ZonedDate): ZonedDate {
    return this.#nextBoundary(date, this.timeFrame.end, "end");
  }

  #nextBoundary(date: ZonedDate, time: DayTime, kind: string): ZonedDate {
    for (let i = date.weekday; i <= date.weekday + 7; i++) {
      const scheduleWeekday = i % 7 === 0 ? 7 : i % 7;
      // Built from the calendar day, so the wall-clock time stays the same across a daylight-saving change.
      const moment = date.atSameZone(date.year, date.month, date.day + i - date.weekday, time.hour, time.minute);
      if (this.isDayIncluded(scheduleWeekday) && moment.isAfter(date)) return moment;
    }
    warning(`No next ${kind} date found for schedule with date ${date.toString()} (weekday ${String(date.weekday)}).`);
    return date;
  }

  equals(other: WeekSchedule): boolean {
    return (
      other.id === this.id &&
      other.timeFrame.equals(this.timeFrame) &&
      dayNames.every((name) => other[name] === this[name])
    );
  }
}

/** The windows in which a Thing can be done. A null or empty list allows any moment. */
export class WeeklySchedule {
  constructor(public list: WeekSchedule[] | null = null) {}

  isDateIncluded(date: ZonedDate): boolean {
    if (this.list === null || this.list.length === 0) return true;
    return this.list.some((entry) => entry.isDayOfDateIncluded(date) && entry.timeFrame.isInRange(date));
  }

  isDateExcluded(date: ZonedDate): boolean {
    return !this.isDateIncluded(date);
  }

  add(weekSchedule: WeekSchedule): void {
    this.list ??= [];
    if (!this.list.some((element) => element.id === weekSchedule.id)) this.list.push(weekSchedule);
  }

  remove(id: string): void {
    if (this.list === null) return;
    this.list = this.list.filter((element) => element.id !== id);
  }

  update(weekSchedule: WeekSchedule): void {
    if (this.list === null) return;
    const index = this.list.findIndex((element) => element.id === weekSchedule.id);
    warningIf(index < 0, "Trying to update a WeekSchedule that does not exist");
    if (index >= 0) this.list[index] = weekSchedule;
  }

  get isNullOrEmpty(): boolean {
    return this.list === null || this.list.length === 0;
  }

  get isNotEmpty(): boolean {
    return !this.isNullOrEmpty;
  }

  get length(): number {
    return this.list?.length ?? 0;
  }

  copy(): WeeklySchedule {
    return new WeeklySchedule(this.list === null ? null : [...this.list]);
  }

  equals(other: WeeklySchedule): boolean {
    if (this.list === null) return other.list === null;
    const otherList = other.list;
    if (otherList?.length !== this.list.length) return false;
    return this.list.every((entry, index) => otherList[index]?.equals(entry) === true);
  }

  /** The next moment included in the schedule. */
  getNextDateIncluded(date: ZonedDate): ZonedDate {
    return this.#earliest(date, (entry) => entry.getNextDateIncluded(date));
  }

  /** The next start of the schedule. */
  getNextStartDate(date: ZonedDate): ZonedDate {
    return this.#earliest(date, (entry) => entry.getNextStartDate(date));
  }

  /** The next end of the schedule. */
  getNextEndOfScheduleAfterDate(date: ZonedDate): ZonedDate {
    return this.#earliest(date, (entry) => entry.getNextEndDate(date));
  }

  #earliest(date: ZonedDate, next: (entry: WeekSchedule) => ZonedDate): ZonedDate {
    let found: ZonedDate | null = null;
    for (const entry of this.list ?? []) {
      const candidate = next(entry);
      if (found === null || candidate.isBefore(found)) found = candidate;
    }
    return found ?? date;
  }
}
