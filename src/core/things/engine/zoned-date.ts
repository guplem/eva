/**
 * A moment in an IANA time zone, with microseconds: the `TZDateTime` that the `things` CLI passes to the
 * original engine (`things_core`).
 *
 * The engine reads the day, the hour and the weekday of each date in the zone of the date, and builds each new
 * date in that zone (`atSameZone`, `copyWithSameZone`). Dart keeps microseconds, and the engine uses them
 * (`lastMomentOfWeek` is 23:59:59.999999), so this type keeps them too.
 *
 * Two limits: a number holds microseconds exactly only from about 1685 to 2255. The zone data of `Intl` and of the
 * original's `timezone` package agree from 1901 to 2037: before, `Intl` has local mean time, and after, the package
 * has no clock changes. Things are about now, so both limits are far away.
 */

/** A span of time in microseconds, as Dart's `Duration` stores it. */
export type Duration = number;

export const microsecondsPerMillisecond = 1000;
export const microsecondsPerSecond = 1_000_000;
export const microsecondsPerMinute = 60_000_000;
export const microsecondsPerHour = 3_600_000_000;
export const microsecondsPerDay = 86_400_000_000;

/** A duration from its parts, like Dart's `Duration(...)` constructor. */
export function duration(parts: {
  readonly days?: number;
  readonly hours?: number;
  readonly minutes?: number;
  readonly seconds?: number;
  readonly milliseconds?: number;
  readonly microseconds?: number;
}): Duration {
  return (
    (parts.days ?? 0) * microsecondsPerDay +
    (parts.hours ?? 0) * microsecondsPerHour +
    (parts.minutes ?? 0) * microsecondsPerMinute +
    (parts.seconds ?? 0) * microsecondsPerSecond +
    (parts.milliseconds ?? 0) * microsecondsPerMillisecond +
    (parts.microseconds ?? 0)
  );
}

// Dart's `inSeconds` and `inMinutes` cut toward zero, also for a negative span.
// Adding 0 turns -0 into 0: these are integers in Dart, which has no -0 integer.
export const inSeconds = (span: Duration): number => Math.trunc(span / microsecondsPerSecond) + 0;
export const inMinutes = (span: Duration): number => Math.trunc(span / microsecondsPerMinute) + 0;

const floorDiv = (a: number, b: number): number => Math.floor(a / b);
const mod = (a: number, b: number): number => ((a % b) + b) % b;

/** The days from 1970-01-01 to the given day of the proleptic Gregorian calendar (Howard Hinnant's algorithm). */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = floorDiv(y, 400);
  const yearOfEra = y - era * 400;
  const monthFromMarch = month > 2 ? month - 3 : month + 9;
  const dayOfYear = floorDiv(153 * monthFromMarch + 2, 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + floorDiv(yearOfEra, 4) - floorDiv(yearOfEra, 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

function civilFromDays(days: number): { year: number; month: number; day: number } {
  const z = days + 719468;
  const era = floorDiv(z, 146097);
  const dayOfEra = z - era * 146097;
  const yearOfEra = floorDiv(
    dayOfEra - floorDiv(dayOfEra, 1460) + floorDiv(dayOfEra, 36524) - floorDiv(dayOfEra, 146096),
    365,
  );
  const dayOfYear = dayOfEra - (365 * yearOfEra + floorDiv(yearOfEra, 4) - floorDiv(yearOfEra, 100));
  const monthFromMarch = floorDiv(5 * dayOfYear + 2, 153);
  const day = dayOfYear - floorDiv(153 * monthFromMarch + 2, 5) + 1;
  const month = monthFromMarch < 10 ? monthFromMarch + 3 : monthFromMarch - 9;
  return { year: yearOfEra + era * 400 + (month <= 2 ? 1 : 0), month, day };
}

/**
 * The microseconds since the epoch of these calendar fields read as UTC. Values out of range carry over, like in
 * Dart's `DateTime.utc` (day 32 of January is 1 February). `Date.UTC` does not do: it drops microseconds and
 * maps the years 0 to 99 to 1900 and later.
 */
export function civilMicroseconds(
  year: number,
  month = 1,
  day = 1,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0,
  microsecond = 0,
): number {
  const normalizedYear = year + floorDiv(month - 1, 12);
  const normalizedMonth = mod(month - 1, 12) + 1;
  const days = daysFromCivil(normalizedYear, normalizedMonth, 1) + day - 1;
  return (
    days * microsecondsPerDay +
    hour * microsecondsPerHour +
    minute * microsecondsPerMinute +
    second * microsecondsPerSecond +
    millisecond * microsecondsPerMillisecond +
    microsecond
  );
}

/** The calendar fields of a moment read in UTC, with Dart's weekday (Monday is 1, Sunday is 7). */
export interface CalendarFields {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly millisecond: number;
  readonly microsecond: number;
  readonly weekday: number;
}

export function calendarFields(micros: number): CalendarFields {
  const days = floorDiv(micros, microsecondsPerDay);
  let rest = micros - days * microsecondsPerDay;
  const hour = floorDiv(rest, microsecondsPerHour);
  rest -= hour * microsecondsPerHour;
  const minute = floorDiv(rest, microsecondsPerMinute);
  rest -= minute * microsecondsPerMinute;
  const second = floorDiv(rest, microsecondsPerSecond);
  rest -= second * microsecondsPerSecond;
  const millisecond = floorDiv(rest, microsecondsPerMillisecond);
  const microsecond = rest - millisecond * microsecondsPerMillisecond;
  // 1970-01-01 was a Thursday, day 4.
  return { ...civilFromDays(days), hour, minute, second, millisecond, microsecond, weekday: mod(days + 3, 7) + 1 };
}

export const isLeapYear = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

export function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    case 2:
      return isLeapYear(year) ? 29 : 28;
    default:
      return 31;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
const offsetCache = new Map<string, number>();
const offsetCacheLimit = 100_000;

/** The offset of [zone] at a moment, in microseconds. Eva reads zones with `Intl` elsewhere too (`time-format.ts`). */
function offsetAt(zone: string, epochMilliseconds: number): number {
  if (zone === "UTC") return 0;
  // An offset changes only on a whole second, so the second is the key.
  const second = floorDiv(epochMilliseconds, 1000);
  const key = `${zone} ${String(second)}`;
  const cached = offsetCache.get(key);
  if (cached !== undefined) return cached;
  let formatter = formatters.get(zone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      hourCycle: "h23",
      era: "short",
    });
    formatters.set(zone, formatter);
  }
  const parts = formatter.formatToParts(second * 1000);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((item) => item.type === type)?.value ?? "0");
  const era = parts.find((item) => item.type === "era")?.value ?? "AD";
  const year = era === "BC" ? 1 - part("year") : part("year");
  const wall = civilMicroseconds(year, part("month"), part("day"), part("hour"), part("minute"), part("second"));
  const offset = wall - second * microsecondsPerSecond;
  if (offsetCache.size >= offsetCacheLimit) offsetCache.clear();
  offsetCache.set(key, offset);
  return offset;
}

/** The offset of [zone] at a moment in microseconds since the epoch, in minutes. */
export const zoneOffsetMinutes = (zone: string, micros: number): number =>
  offsetAt(zone, floorDiv(micros, microsecondsPerMillisecond)) / microsecondsPerMinute;

export class ZonedDate implements CalendarFields {
  readonly #fields: CalendarFields;

  private constructor(
    /** Microseconds since 1970-01-01T00:00:00Z. */
    readonly microsecondsSinceEpoch: number,
    /** The IANA zone, such as "Europe/Madrid" or "UTC". */
    readonly zone: string,
  ) {
    this.#fields = calendarFields(
      microsecondsSinceEpoch + offsetAt(zone, floorDiv(microsecondsSinceEpoch, microsecondsPerMillisecond)),
    );
  }

  static fromMicroseconds(micros: number, zone: string): ZonedDate {
    return new ZonedDate(micros, zone);
  }

  /** The date with these fields in [zone]: Dart's `TZDateTime(location, ...)`. */
  static of(
    zone: string,
    year: number,
    month = 1,
    day = 1,
    hour = 0,
    minute = 0,
    second = 0,
    millisecond = 0,
    microsecond = 0,
  ): ZonedDate {
    return new ZonedDate(
      civilMicroseconds(year, month, day, hour, minute, second, millisecond, microsecond),
      zone,
    ).atSameZone(year, month, day, hour, minute, second, millisecond, microsecond);
  }

  get year(): number {
    return this.#fields.year;
  }
  get month(): number {
    return this.#fields.month;
  }
  get day(): number {
    return this.#fields.day;
  }
  get hour(): number {
    return this.#fields.hour;
  }
  get minute(): number {
    return this.#fields.minute;
  }
  get second(): number {
    return this.#fields.second;
  }
  get millisecond(): number {
    return this.#fields.millisecond;
  }
  get microsecond(): number {
    return this.#fields.microsecond;
  }
  /** Monday is 1, Sunday is 7, as in Dart. */
  get weekday(): number {
    return this.#fields.weekday;
  }

  get timeZoneOffsetMinutes(): number {
    return zoneOffsetMinutes(this.zone, this.microsecondsSinceEpoch);
  }

  /** The same moment in [zone]. */
  inZone(zone: string): ZonedDate {
    return new ZonedDate(this.microsecondsSinceEpoch, zone);
  }

  add(span: Duration): ZonedDate {
    return new ZonedDate(this.microsecondsSinceEpoch + span, this.zone);
  }

  subtract(span: Duration): ZonedDate {
    return new ZonedDate(this.microsecondsSinceEpoch - span, this.zone);
  }

  difference(other: ZonedDate): Duration {
    return this.microsecondsSinceEpoch - other.microsecondsSinceEpoch;
  }

  isBefore(other: ZonedDate): boolean {
    return this.microsecondsSinceEpoch < other.microsecondsSinceEpoch;
  }

  isAfter(other: ZonedDate): boolean {
    return this.microsecondsSinceEpoch > other.microsecondsSinceEpoch;
  }

  isAtSameMomentAs(other: ZonedDate): boolean {
    return this.microsecondsSinceEpoch === other.microsecondsSinceEpoch;
  }

  compareTo(other: ZonedDate): number {
    return Math.sign(this.microsecondsSinceEpoch - other.microsecondsSinceEpoch);
  }

  /** Dart's `==` of `TZDateTime`: the same moment in the same zone. */
  equals(other: ZonedDate): boolean {
    return this.microsecondsSinceEpoch === other.microsecondsSinceEpoch && this.zone === other.zone;
  }

  isSameDay(other: ZonedDate): boolean {
    return other.year === this.year && other.month === this.month && other.day === this.day;
  }

  isSameWeek(other: ZonedDate): boolean {
    const startWeek = this.firstMomentOfWeek();
    const endWeek = this.lastMomentOfWeek();
    return !startWeek.isAfter(other) && !endWeek.isBefore(other);
  }

  isSameMonth(other: ZonedDate): boolean {
    return other.year === this.year && other.month === this.month;
  }

  isSameYear(other: ZonedDate): boolean {
    return other.year === this.year;
  }

  /** The start of the first day of the week. [firstWeekday] is 1 (Monday) to 7 (Sunday). */
  firstMomentOfWeek(firstWeekday?: number): ZonedDate {
    let days = this.weekday - (firstWeekday ?? 1);
    if (days < 0) days += 7;
    return this.atSameZone(this.year, this.month, this.day - days, 0, 0, 0, 0, 0);
  }

  /** The last microsecond of the last day of the week. */
  lastMomentOfWeek(firstWeekday?: number): ZonedDate {
    let days = (firstWeekday ?? 1) - 1 - this.weekday;
    if (days < 0) days += 7;
    return this.atSameZone(this.year, this.month, this.day + days, 23, 59, 59, 999, 999);
  }

  get isLeapYear(): boolean {
    return isLeapYear(this.year);
  }

  get daysInMonth(): number {
    return daysInMonth(this.year, this.month);
  }

  get daysInYear(): number {
    return this.isLeapYear ? 366 : 365;
  }

  /**
   * The date with these calendar fields in the zone of this date. Values out of range carry over. A time that
   * the clocks skip at a daylight-saving change moves forward. The steps are those of `atSameZone` in the
   * original, for a zoned date.
   */
  atSameZone(
    year: number,
    month = 1,
    day = 1,
    hour = 0,
    minute = 0,
    second = 0,
    millisecond = 0,
    microsecond = 0,
  ): ZonedDate {
    const target = civilMicroseconds(year, month, day, hour, minute, second, millisecond, microsecond);
    let result = ZonedDate.fromMicroseconds(this.microsecondsSinceEpoch, this.zone);
    let previous = result;
    // Each step corrects the offset of the step before. Two steps reach any time that exists; more never help.
    for (let step = 0; step < 4; step++) {
      const gap = target - result.#wallClock();
      if (gap === 0) return result;
      previous = result;
      result = result.add(gap);
    }
    // The time does not exist, so the steps jump between the moments just before and just after the skipped hour.
    return result.#wallClock() > target ? result : previous;
  }

  /** This date with the given fields changed, in the zone of this date. */
  copyWithSameZone(fields: Partial<Omit<CalendarFields, "weekday">>): ZonedDate {
    return this.atSameZone(
      fields.year ?? this.year,
      fields.month ?? this.month,
      fields.day ?? this.day,
      fields.hour ?? this.hour,
      fields.minute ?? this.minute,
      fields.second ?? this.second,
      fields.millisecond ?? this.millisecond,
      fields.microsecond ?? this.microsecond,
    );
  }

  #wallClock(): number {
    return civilMicroseconds(
      this.year,
      this.month,
      this.day,
      this.hour,
      this.minute,
      this.second,
      this.millisecond,
      this.microsecond,
    );
  }

  /** The stored form: Dart's `toUtc().toIso8601String()`, such as "2024-03-05T06:07:08.009Z". */
  toStoredText(): string {
    const utc = calendarFields(this.microsecondsSinceEpoch);
    const pad = (value: number, width: number): string => String(Math.abs(value)).padStart(width, "0");
    const sign = utc.year < 0 ? "-" : "+";
    // Dart writes four digits from -9999 to 9999, and six digits with a sign beyond.
    const year =
      Math.abs(utc.year) <= 9999 ? `${utc.year < 0 ? "-" : ""}${pad(utc.year, 4)}` : `${sign}${pad(utc.year, 6)}`;
    const micro = utc.microsecond === 0 ? "" : pad(utc.microsecond, 3);
    return `${year}-${pad(utc.month, 2)}-${pad(utc.day, 2)}T${pad(utc.hour, 2)}:${pad(utc.minute, 2)}:${pad(utc.second, 2)}.${pad(utc.millisecond, 3)}${micro}Z`;
  }

  toString(): string {
    return `${this.toStoredText()} (${this.zone})`;
  }
}

// The grammar of Dart's `DateTime.parse`.
const dartDatePattern =
  /^([+-]?\d{4,6})-?(\d\d)-?(\d\d)(?:[ T](\d\d)(?::?(\d\d)(?::?(\d\d)(?:[.,](\d+))?)?)?( ?[zZ]| ?([-+])(\d\d)(?::?(\d\d))?)?)?$/;

/**
 * Reads a date text as Dart's `DateTime.parse` does, in UTC. Dart reads a text with no offset in the zone of the
 * machine. This copy reads it as UTC, because a server must never use the zone of its machine. Digits after the sixth
 * of a fraction are cut off.
 */
export function parseStoredDate(text: string): ZonedDate {
  const match = dartDatePattern.exec(text);
  if (match === null) throw new Error(`Invalid date format: ${text}`);
  const number = (index: number): number => Number(match[index] ?? "0");
  const fraction = (match[7] ?? "").slice(0, 6).padEnd(6, "0");
  let micros = civilMicroseconds(number(1), number(2), number(3), number(4), number(5), number(6), 0, Number(fraction));
  if (match[9] !== undefined) {
    const sign = match[9] === "-" ? -1 : 1;
    micros -= sign * (number(10) * microsecondsPerHour + number(11) * microsecondsPerMinute);
  }
  return ZonedDate.fromMicroseconds(micros, "UTC");
}
