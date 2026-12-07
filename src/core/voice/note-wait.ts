/**
 * How far a voice note is, and how long it still takes (#1303). whisper.cpp tells its progress only
 * once per 30 seconds of audio, so a short note would show nothing. Eva therefore learns how fast this
 * computer turns audio into text, and estimates each note from its length. Whisper's own progress
 * corrects the estimate when it is ahead.
 */

/** What Eva knows of a note that she turns into text. */
export interface NoteFacts {
  /** When the work on this note started, or null while it waits for another note. */
  readonly startedAtMs: number | null;
  /** The length of the note, or null before ffmpeg decodes it. */
  readonly audioSeconds: number | null;
  /** The time this computer took for each second of audio, or null before the first note. */
  readonly msPerAudioSecond: number | null;
  /** The last progress that whisper told, from 0 to 1. */
  readonly whisperShare: number | null;
}

export interface NoteWait {
  /** From 0 to 1, or null when Eva knows nothing yet. */
  readonly share: number | null;
  /** The time that the note still takes, or null when Eva cannot tell. */
  readonly leftMs: number | null;
}

/** An estimate can be too short, so the bar stops here until the text arrives. */
const highestShare = 0.95;

export function noteWait(facts: NoteFacts, nowMs: number): NoteWait {
  if (facts.startedAtMs === null) return { share: null, leftMs: null };
  const elapsedMs = Math.max(0, nowMs - facts.startedAtMs);
  const expectedMs =
    facts.audioSeconds === null || facts.msPerAudioSecond === null ? null : facts.audioSeconds * facts.msPerAudioSecond;
  const estimate = expectedMs === null || expectedMs <= 0 ? null : elapsedMs / expectedMs;
  const share = Math.max(estimate ?? -1, facts.whisperShare ?? -1);
  if (share < 0) return { share: null, leftMs: null };
  // The time so far tells the time left: a note at 25% after 5 s takes 15 s more.
  const leftMs = share >= 1 ? 0 : share === 0 ? null : Math.round((elapsedMs * (1 - share)) / share);
  return { share: Math.min(highestShare, share), leftMs };
}

/** whisper-cli `--print-progress` writes `whisper_print_progress_callback: progress =  40%`. */
export function whisperShare(line: string): number | null {
  const match = /progress\s*=\s*(\d+)%/.exec(line);
  return match === null ? null : Math.min(100, Number(match[1])) / 100;
}

/**
 * The speed after one more note. Each note moves the speed half way, so the estimate follows a
 * change, such as a busy computer, and one odd note does not ruin it.
 */
export function learnedSpeed(old: number | null, tookMs: number, audioSeconds: number): number | null {
  if (audioSeconds <= 0) return old;
  const measured = tookMs / audioSeconds;
  return old === null ? measured : (old + measured) / 2;
}
