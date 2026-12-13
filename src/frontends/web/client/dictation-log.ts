/**
 * The log of the dictation experiment (#1375). It stays in the memory of the page and goes nowhere by itself:
 * the person exports it as a file. It holds times and the heard text, and never audio.
 */

export interface DictationLogLine {
  readonly seq: number;
  /** Milliseconds since the log began. */
  readonly atMs: number;
  readonly kind: string;
  readonly data: Readonly<Record<string, unknown>>;
}

export interface DictationLog {
  readonly add: (kind: string, data: Readonly<Record<string, unknown>>) => void;
  readonly lines: () => readonly DictationLogLine[];
  readonly count: () => number;
  /** A number that moves with each change. A full log keeps its count, so the card follows this. */
  readonly version: () => number;
  /** The lines that a full log dropped. */
  readonly dropped: () => number;
  readonly clear: () => void;
  /** Calls `onChange` after each change. Returns the function that stops the calls. */
  readonly listen: (onChange: () => void) => () => void;
}

/** A model call each 0.3 seconds gives about 200 lines a minute, so this holds more than an hour. */
const usualLimit = 20_000;

export function createDictationLog(now: () => number, limit = usualLimit): DictationLog {
  const most = Math.max(1, limit);
  const startedAt = now();
  const listeners = new Set<() => void>();
  let lines: DictationLogLine[] = [];
  let nextSeq = 1;
  let dropped = 0;
  let version = 0;
  const tell = (): void => {
    version += 1;
    for (const listener of listeners) listener();
  };
  return {
    add: (kind, data) => {
      lines.push({ seq: nextSeq, atMs: Math.round(now() - startedAt), kind, data });
      nextSeq += 1;
      if (lines.length > most) {
        dropped += lines.length - most;
        lines = lines.slice(-most);
      }
      tell();
    },
    lines: () => lines,
    count: () => lines.length,
    version: () => version,
    dropped: () => dropped,
    clear: () => {
      lines = [];
      dropped = 0;
      tell();
    },
    listen: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
}

export interface DictationLogSummary {
  readonly modelCalls: number;
  /** The middle time of the model calls, which one slow call does not move. Of two middle calls, the slower. */
  readonly middleCallMs: number | null;
  readonly worstCallMs: number | null;
  /** The longest time that the page could not react. */
  readonly worstStopMs: number | null;
}

function numbersOf(lines: readonly DictationLogLine[], kind: string, key: string): number[] {
  return lines.flatMap((line) => {
    const value = line.kind === kind ? line.data[key] : undefined;
    return typeof value === "number" ? [value] : [];
  });
}

/** The few numbers that tell a person on the card how the test went. */
export function logSummary(lines: readonly DictationLogLine[]): DictationLogSummary {
  const calls = numbersOf(lines, "model-call", "wallMs").sort((first, second) => first - second);
  const stops = numbersOf(lines, "page-stop", "ms");
  return {
    modelCalls: calls.length,
    middleCallMs: calls[Math.floor(calls.length / 2)] ?? null,
    worstCallMs: calls.at(-1) ?? null,
    worstStopMs: stops.length === 0 ? null : Math.max(...stops),
  };
}

/** The file that the person exports. `facts` describes the browser and the device. */
export function logText(log: DictationLog, facts: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({ experiment: "eva-dictation", facts, dropped: log.dropped(), lines: log.lines() }, null, 1);
}

/** A colon in a file name fails on some phones. */
export function logFileName(at: Date, extension: "json" | "txt"): string {
  return `eva-dictation-log-${at
    .toISOString()
    .replace(/\.\d+Z$/, "Z")
    .replaceAll(":", "-")}.${extension}`;
}
