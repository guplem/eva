/**
 * The table of a CSV or TSV file on the Files page (#1210): its header and rows, how each column
 * sorts, and the rows that the filters keep. Eva reads the text with this small parser of her own,
 * so the page needs no table library.
 */

export interface Table {
  readonly header: readonly string[];
  /** Each row has one cell for each column of the header. */
  readonly rows: readonly (readonly string[])[];
}

type Separator = "," | ";" | "\t";

/** A comma comes first, so it wins when two separators are as frequent. */
const separators: readonly Separator[] = [",", ";", "\t"];

function isTsv(path: string): boolean {
  return path.toLowerCase().endsWith(".tsv");
}

/** A bank export can start with a title line, so the first row alone does not choose the separator. */
const sampledRecords = 5;

/**
 * The separator that gives the same count of cells in the most of the first rows. A sum of the
 * splits would choose the decimal commas of a file with semicolons. The rows come from
 * `recordsOf`, so the choice and the table read each quote the same way.
 */
function separatorOf(text: string): Separator {
  let best: Separator = ",";
  let most = 0;
  let widest = 0;
  for (const separator of separators) {
    const steady = new Map<number, number>();
    for (const record of recordsOf(text, separator, sampledRecords) ?? []) {
      if (record.length > 1) steady.set(record.length, (steady.get(record.length) ?? 0) + 1);
    }
    for (const [width, count] of steady) {
      // With as many steady rows, the separator that gives more columns wins.
      if (count > most || (count === most && width > widest)) [best, most, widest] = [separator, count, width];
    }
  }
  return best;
}

/**
 * The records of the text as RFC 4180 writes them, or null when a quote never closes. With a
 * `limit`, the read stops after that count of records.
 */
function recordsOf(text: string, separator: Separator, limit = Infinity): string[][] | null {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  /** True from the quote that opens a cell to the quote that closes it. */
  let quoted = false;
  /** True when the cell had quotes, so an empty quoted cell still makes a row. */
  let hadQuotes = false;
  const endRecord = (): void => {
    record.push(cell);
    // An empty line is no row.
    if (record.length > 1 || cell !== "" || hadQuotes) records.push(record);
    record = [];
    cell = "";
    hadQuotes = false;
  };
  for (let index = 0; index < text.length; index += 1) {
    const letter = text.charAt(index);
    if (quoted) {
      if (letter !== '"') cell += letter;
      else if (text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (letter === '"' && cell === "" && !hadQuotes) {
      quoted = true;
      hadQuotes = true;
    } else if (letter === separator) {
      record.push(cell);
      cell = "";
      hadQuotes = false;
    } else if (letter === "\n" || letter === "\r") {
      // An old Mac export ends each line with a lone carriage return.
      if (letter === "\r" && text[index + 1] === "\n") index += 1;
      endRecord();
      if (records.length >= limit) return records;
    } else cell += letter;
  }
  if (quoted) return null;
  endRecord();
  return records;
}

/**
 * The table of a file, or null when the text is no table: an empty file, or a quote that never
 * closes. The page then shows the plain text.
 */
export function parseTable(text: string, path: string): Table | null {
  // Excel starts a CSV file with a byte order mark, which is no part of the first name.
  const clean = text.startsWith("﻿") ? text.slice(1) : text;
  if (clean.trim() === "") return null;
  const records = recordsOf(clean, isTsv(path) ? "\t" : separatorOf(clean));
  const first = records?.[0];
  if (records === null || first === undefined) return null;
  const width = records.reduce((most, record) => Math.max(most, record.length), 0);
  const header = Array.from({ length: width }, (_, index) => {
    const name = (first[index] ?? "").trim();
    return name === "" ? `Column ${index + 1}` : name;
  });
  const rows = records
    .slice(1)
    .map((record) =>
      record.length === width ? record : [...record, ...Array<string>(width - record.length).fill("")],
    );
  return { header, rows };
}

export interface ColumnKind {
  readonly kind: "number" | "date" | "text";
  /** The value that a cell sorts by. Null for an empty cell, and for each cell of a text column. */
  readonly valueOf: (cell: string) => number | null;
}

const textKind: ColumnKind = { kind: "text", valueOf: () => null };

/** A sign, then digits with points and commas. */
const numberForm = /^[+-]?(?:\d+(?:[.,]\d+)*|[.,]\d+)$/;

/** A float holds 15 digits exactly. A longer whole number, such as an account number, would lose its last digits. */
const mostDigits = 15;

/**
 * The value of a number with this decimal mark, or null when the cell is no such number. Groups of
 * thousands have 3 digits each, so a version such as `1.10.0` and an address are no numbers. A whole
 * number that starts with a zero, such as `0012`, is an identifier.
 */
function numberValue(bare: string, decimal: Mark): number | null {
  const group = otherMark(decimal);
  const [whole = "", fraction, ...rest] = bare.replace(/^[+-]/, "").split(decimal);
  if (rest.length > 0 || fraction === "") return null;
  const groups = whole.split(group);
  const first = groups[0] ?? "";
  const grouped = groups.length > 1;
  if (grouped && (first.length < 1 || first.length > 3 || groups.slice(1).some((part) => part.length !== 3)))
    return null;
  const digits = groups.join("");
  if (digits.length > 1 && digits.startsWith("0")) return null;
  // Only the whole part counts: `0.30000000000000004` is a real number, and its sort needs no last digit.
  if (digits.length > mostDigits) return null;
  if (digits === "" && fraction === undefined) return null;
  const value = Number(`${bare.startsWith("-") ? "-" : ""}${digits === "" ? "0" : digits}.${fraction ?? "0"}`);
  return Number.isNaN(value) ? null : value;
}

/** Digits in groups of 3 with a space between them, as France and Sweden write thousands. */
const spacedGroups = /^([+-]?\d{1,3})((?:\s\d{3})+)((?:[.,]\d+)?)$/;

/**
 * The digits and marks of a number cell, with no currency sign and no percent sign. A space stays
 * when it groups no thousands, so a phone number such as `555 1234` is no number.
 */
function bareNumber(cell: string): string {
  const bare = cell
    .replace(/[\p{Sc}%]/gu, "")
    .trim()
    .replace("\u2212", "-")
    .replace(/^([+-])\s+/, "$1");
  return spacedGroups.test(bare) ? bare.replace(/\s/g, "") : bare;
}

type Mark = "." | ",";
const otherMark = (mark: Mark): Mark => (mark === "." ? "," : ".");

/**
 * The decimal mark that one number proves, or null when the number fits both readings, such as
 * `1,234` and `12`.
 */
function decimalMarkOf(bare: string): Mark | null {
  const marks = (bare.match(/[.,]/g) ?? []) as Mark[];
  const last = marks.at(-1);
  if (last === undefined) return null;
  // With both marks, the last one is the decimal mark. A mark that repeats groups thousands.
  if (marks.includes(otherMark(last))) return last;
  if (marks.length > 1) return otherMark(last);
  const at = bare.indexOf(last);
  const before = bare.slice(0, at).replace(/^[+-]/, "");
  const after = bare.length - at - 1;
  // A group has 3 digits, after 1 to 3 digits that do not start with a zero.
  return after !== 3 || before.length > 3 || before === "" || before.startsWith("0") ? last : null;
}

function numberKind(cells: readonly string[]): ColumnKind | null {
  let decimal: Mark | null = null;
  for (const cell of cells) {
    const bare = bareNumber(cell);
    if (!numberForm.test(bare)) return null;
    const mark = decimalMarkOf(bare);
    if (mark === null) continue;
    // Two cells that need two readings: the column is no column of numbers.
    if (decimal !== null && decimal !== mark) return null;
    decimal = mark;
  }
  const mark = decimal ?? ".";
  const valueOf = (cell: string): number | null => {
    const bare = bareNumber(cell);
    return bare === "" ? null : numberValue(bare, mark);
  };
  return cells.every((cell) => valueOf(cell) !== null) ? { kind: "number", valueOf } : null;
}

const time = String.raw`(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?)?`;
/** `2025-12-31`, with or without a time and a time zone. */
const isoDate = new RegExp(String.raw`^(\d{4})-(\d{1,2})-(\d{1,2})${time}(?:Z|([+-])(\d{2}):?(\d{2}))?$`);
/** `31/12/2025` or `12/31/2025`, with `/`, `-` or `.`. */
const localDate = new RegExp(String.raw`^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})${time}$`);

/** The time of a date in milliseconds, or null for a date that no calendar has, such as 31 February. */
function timeOf(year: number, month: number, day: number, clock: readonly (string | undefined)[]): number | null {
  const [hours = 0, minutes = 0, seconds = 0] = clock.map((part) => Number(part ?? 0));
  // `Date.UTC` turns 10:99 into 11:39, so the clock gets its own check.
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  const value = Date.UTC(year, month - 1, day, hours, minutes, seconds);
  const date = new Date(value);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? value : null;
}

function dateValue(cell: string, monthFirst: boolean): number | null {
  const text = cell.trim();
  const iso = isoDate.exec(text);
  if (iso !== null) {
    const value = timeOf(Number(iso[1]), Number(iso[2]), Number(iso[3]), iso.slice(4, 7));
    // 23:00-10:00 is later than 00:00+10:00 of the next day.
    const offset = (Number(iso[8] ?? 0) * 60 + Number(iso[9] ?? 0)) * 60_000 * (iso[7] === "-" ? -1 : 1);
    return value === null ? null : value - offset;
  }
  const local = localDate.exec(text);
  if (local === null) return null;
  const [first, second] = [Number(local[1]), Number(local[3])];
  const [day, month] = monthFirst ? [second, first] : [first, second];
  return timeOf(Number(local[4]), month, day, local.slice(5, 8));
}

/** Eva reads the day first, as in Europe. She reads the month first when a date cannot be day first. */
function dateKind(cells: readonly string[]): ColumnKind | null {
  for (const monthFirst of [false, true]) {
    const valueOf = (cell: string): number | null => dateValue(cell, monthFirst);
    if (cells.every((cell) => valueOf(cell) !== null)) return { kind: "date", valueOf };
  }
  return null;
}

/** How each column sorts. Eva decides for the whole column, so one column never mixes two readings. */
export function columnKinds(table: Table): ColumnKind[] {
  return table.header.map((_, column) => {
    const cells = table.rows.map((row) => row[column] ?? "").filter((cell) => cell.trim() !== "");
    if (cells.length === 0) return textKind;
    return dateKind(cells) ?? numberKind(cells) ?? textKind;
  });
}

export interface TableSort {
  readonly column: number;
  readonly direction: "up" | "down";
}

/** `file2` comes before `file10`, and the letter case does not count. */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * The rows that the filters keep, in the order of the sort. A filter keeps the rows whose cell
 * holds its text, in any letter case. An empty cell sorts last in both directions.
 */
export function shownRows(
  table: Table,
  kinds: readonly ColumnKind[],
  sort: TableSort | null,
  filters: readonly string[],
): readonly (readonly string[])[] {
  const wanted = filters
    .map((filter, column) => ({ column, text: filter.trim().toLowerCase() }))
    .filter((filter) => filter.text !== "");
  const kept =
    wanted.length === 0
      ? table.rows
      : table.rows.filter((row) =>
          wanted.every((filter) => (row[filter.column] ?? "").toLowerCase().includes(filter.text)),
        );
  if (sort === null) return kept;
  const kind = kinds[sort.column] ?? textKind;
  const sign = sort.direction === "up" ? 1 : -1;
  // Each cell gets its value once, not once for each comparison.
  const keyed = kept.map((row) => {
    const cell = row[sort.column] ?? "";
    return { row, cell, empty: cell.trim() === "", value: kind.valueOf(cell) };
  });
  keyed.sort((left, right) => {
    if (left.empty || right.empty) return Number(left.empty) - Number(right.empty);
    if (left.value !== null && right.value !== null) return sign * (left.value - right.value);
    return sign * collator.compare(left.cell, right.cell);
  });
  return keyed.map((entry) => entry.row);
}
