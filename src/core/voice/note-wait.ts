/**
 * How far a voice note is, and how long it still takes (#1303). whisper.cpp tells its progress only
 * once per 30 seconds of audio, so a short note would show nothing. Eva therefore keeps the length and
 * the time of the last notes of each model, and estimates each note from its length. Whisper's own
 * progress corrects the estimate when it is ahead.
 */

/** What Eva knows of a note that she turns into text. */
export interface NoteFacts {
  /** When the work on this note started, or null while it waits for another note. */
  readonly startedAtMs: number | null;
  /** The time that the whole note should take, or null when Eva cannot tell yet. */
  readonly expectedMs: number | null;
  /** The last progress that whisper told, from 0 to 1. */
  readonly whisperShare: number | null;
  /** When whisper told it. */
  readonly whisperAtMs: number | null;
}

export interface NoteWait {
  /** From 0 to 1, or null when Eva knows nothing yet. */
  readonly share: number | null;
  /** The time that the note still takes, or null when Eva cannot tell. */
  readonly leftMs: number | null;
}

/** A note that ended: its length, and the time it took from start to text. */
export interface PastNote {
  readonly seconds: number;
  readonly tookMs: number;
}

/** An estimate can be too short, so the bar stops here until the text arrives. */
const highestShare = 0.95;
/** Enough notes to follow a change of the computer, such as a new GPU, and few enough to keep the file small. */
const keptNotes = 10;

export function noteWait(facts: NoteFacts, nowMs: number): NoteWait {
  if (facts.startedAtMs === null) return { share: null, leftMs: null };
  const elapsedMs = Math.max(0, nowMs - facts.startedAtMs);
  const estimate = facts.expectedMs === null || facts.expectedMs <= 0 ? null : elapsedMs / facts.expectedMs;
  const told = facts.whisperShare === null || facts.whisperAtMs === null ? null : facts.whisperShare;
  if (estimate === null && told === null) return { share: null, leftMs: null };
  if (told !== null && told > (estimate ?? -1) && facts.whisperAtMs !== null) {
    // Whisper tells its share only once per 30 s of audio. The time left counts down from when it told it.
    const toldAfterMs = Math.max(0, facts.whisperAtMs - facts.startedAtMs);
    const leftAtToldMs = told >= 1 ? 0 : told === 0 ? null : (toldAfterMs * (1 - told)) / told;
    const sinceToldMs = Math.max(0, nowMs - facts.whisperAtMs);
    return {
      share: Math.min(highestShare, told),
      leftMs: leftAtToldMs === null ? null : Math.max(0, Math.round(leftAtToldMs - sinceToldMs)),
    };
  }
  const share = estimate ?? 0;
  const leftMs =
    facts.expectedMs === null || share === 0 ? null : Math.max(0, Math.round(facts.expectedMs - elapsedMs));
  return { share: Math.min(highestShare, share), leftMs };
}

/** whisper-cli `--print-progress` writes `whisper_print_progress_callback: progress =  40%`. */
export function whisperShare(line: string): number | null {
  const match = /progress\s*=\s*(\d+)%/.exec(line);
  return match === null ? null : Math.min(100, Number(match[1])) / 100;
}

/**
 * The time that a note of this length should take, or null with no past note.
 * Each note has a fixed part, such as the load of the model, and a part for each second of audio.
 * A straight line through the past notes finds both. Notes of one length only show their average speed.
 */
export function expectedTime(past: readonly PastNote[], seconds: number): number | null {
  if (past.length === 0) return null;
  const meanSeconds = past.reduce((sum, note) => sum + note.seconds, 0) / past.length;
  const meanMs = past.reduce((sum, note) => sum + note.tookMs, 0) / past.length;
  let spread = 0;
  let together = 0;
  for (const note of past) {
    spread += (note.seconds - meanSeconds) ** 2;
    together += (note.seconds - meanSeconds) * (note.tookMs - meanMs);
  }
  const perSecond = spread > 0 ? together / spread : 0;
  const fixedMs = meanMs - perSecond * meanSeconds;
  // A line that goes down, or that starts below zero, comes from odd notes: use the average speed instead.
  if (perSecond <= 0 || fixedMs < 0) return (meanMs / meanSeconds) * seconds;
  return fixedMs + perSecond * seconds;
}

/**
 * The past notes with one more, the newest last. A note with no length or no real time teaches nothing:
 * the answer is then `past` itself, so the caller saves nothing.
 */
export function withPastNote(past: readonly PastNote[], note: PastNote): readonly PastNote[] {
  if (note.seconds <= 0 || note.tookMs <= 0) return past;
  return [...past, note].slice(-keptNotes);
}
