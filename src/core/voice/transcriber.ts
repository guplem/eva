/**
 * Voice notes become text on this machine, so audio never leaves it
 * (lessons 71, 123). ffmpeg decodes the audio of Telegram or of the web page to 16 kHz WAV, and a whisper.cpp
 * binary transcribes it. One note runs at a time.
 *
 * Lesson 123 keeps audio in memory only. whisper.cpp reads a file, so the audio lives in a
 * private temporary folder for the run and is deleted right after, even on a failure. A folder
 * that Windows still holds is deleted at the start of the next note.
 *
 * Each note reports its progress (#1303). After each note, the transcriber keeps its length and its
 * time with that model, so the next note can estimate its wait.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { readJsonTolerant, writeFileAtomic } from "../../shared/files.ts";
import { missingLibraryHelp } from "../engine-install/voice-install.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import { expectedTime, keptNotes, whisperShare, withPastNote, type NoteFacts, type PastNote } from "./note-wait.ts";

export interface VoiceTools {
  readonly ffmpegExecutable: string;
  readonly whisperExecutable: string;
  readonly modelPath: string;
  /** A whisper.cpp VAD model; with it, whisper skips the silence (lesson 123). */
  readonly vadModelPath: string | null;
  /** A language code such as `es`, or null to let whisper detect it. */
  readonly language: string | null;
}

export interface TranscriberOptions {
  /** Read at each note, so a model chosen in Settings applies to the next note (#1236). */
  readonly tools: () => VoiceTools;
  readonly runner: ProcessRunner;
  readonly environment: Readonly<Record<string, string>>;
  /** A folder that only this instance uses, such as the instance's state folder. */
  readonly temporaryRoot: string;
  /** The clock that measures how fast this computer works. Absent: the system clock. */
  readonly now?: () => number;
}

/** Gets each new fact of a note while Eva turns it into text (#1303). */
export type NoteReport = (fact: Partial<NoteFacts>) => void;

export type Transcribe = (audio: Uint8Array, report?: NoteReport) => Promise<string>;

const decodeTimeoutMs = 60_000;
const transcribeTimeoutMs = 180_000;
/**
 * The extra time for each second of audio. On a computer with no GPU, the largest model reads
 * 30 seconds of speech in about 115 seconds (#1236), so a fixed time cuts a long note.
 */
const transcribeMsPerAudioSecond = 10_000;
/** One note runs at a time, so a stuck whisper holds every later note. The extra time stops here. */
const maxExtraTranscribeMs = 3_600_000;
/** 16 kHz, one channel, 16 bits: the WAV that ffmpeg writes. */
const waveBytesPerSecond = 32_000;
/** whisper.cpp marks a span with no words, such as `[BLANK_AUDIO]` or `(silence)`. */
const nonSpeechPattern = /\[[^\]]*\]|\([^)]*\)/g;

export function createTranscriber(options: TranscriberOptions): Transcribe {
  let queue: Promise<unknown> = Promise.resolve();
  return (audio, report) => {
    const run = queue.then(() => transcribeOnce(options, audio, report));
    queue = run.catch(() => undefined);
    return run;
  };
}

async function transcribeOnce(
  options: TranscriberOptions,
  audio: Uint8Array,
  report: NoteReport = () => undefined,
): Promise<string> {
  const { runner, environment } = options;
  const now = options.now ?? Date.now;
  const tools = options.tools();
  // A new instance has no state folder until it saves its first file.
  mkdirSync(options.temporaryRoot, { recursive: true });
  removeLeftAudio(options.temporaryRoot, "voice-");
  const timesFile = join(options.temporaryRoot, timesFileName);
  const model = basename(tools.modelPath);
  const startedAtMs = now();
  const past = readPastNotes(timesFile)[model] ?? [];
  report({ startedAtMs });
  const folder = mkdtempSync(join(options.temporaryRoot, "voice-"));
  try {
    const input = join(folder, "note.ogg");
    const wave = join(folder, "note.wav");
    writeFileSync(input, audio, { mode: 0o600 });
    const decode = await runner.run(
      [tools.ffmpegExecutable, "-nostdin", "-loglevel", "error", "-i", input, "-ar", "16000", "-ac", "1", wave],
      { cwd: folder, environment, timeoutMs: decodeTimeoutMs },
    );
    if (decode.exitCode !== 0) throw failure("ffmpeg", "ffmpeg could not decode the voice note", decode.stderr);
    const seconds = audioSeconds(wave);
    report({ expectedMs: expectedTime(past, seconds) });
    const vad = tools.vadModelPath === null ? [] : ["--vad", "--vad-model", tools.vadModelPath];
    const whisperTimeoutMs =
      transcribeTimeoutMs + Math.min(maxExtraTranscribeMs, Math.ceil(seconds) * transcribeMsPerAudioSecond);
    const result = await runner.run(
      [
        tools.whisperExecutable,
        "--model",
        tools.modelPath,
        "--file",
        wave,
        "--language",
        tools.language ?? "auto",
        "--no-timestamps",
        "--no-prints",
        "--print-progress",
        ...vad,
      ],
      {
        cwd: folder,
        environment,
        timeoutMs: whisperTimeoutMs,
        onErrorLine: (line) => {
          const share = whisperShare(line);
          if (share !== null) report({ whisperShare: share, whisperAtMs: now() });
        },
      },
    );
    if (result.exitCode !== 0)
      throw failure("whisper-cli", "whisper could not transcribe the voice note", withoutProgress(result.stderr));
    const tookMs = now() - startedAtMs;
    // A note cannot really take longer than its timeouts: the computer slept, or its clock jumped.
    const notes = tookMs > decodeTimeoutMs + whisperTimeoutMs ? past : withPastNote(past, { seconds, tookMs });
    if (notes !== past) savePastNotes(timesFile, model, notes);
    return result.stdout.replace(nonSpeechPattern, " ").replace(/\s+/g, " ").trim();
  } finally {
    await removeAudioFolder(folder);
  }
}

/**
 * The file of the last notes of each model on this computer: their length and their time. Its name
 * must not start with `voice-`: `removeLeftAudio` deletes those.
 */
const timesFileName = "transcribe-times.json";

/** The past notes, by model file name. A bad file or a bad note means fewer notes, never an error. */
function readPastNotes(path: string): Record<string, PastNote[]> {
  const read = readJsonTolerant(path);
  if (!read.ok || typeof read.value !== "object" || read.value === null) return {};
  return Object.fromEntries(
    Object.entries(read.value).map(([model, notes]) => [
      model,
      Array.isArray(notes) ? notes.filter(isPastNote).slice(-keptNotes) : [],
    ]),
  );
}

function isPastNote(value: unknown): value is PastNote {
  if (typeof value !== "object" || value === null) return false;
  const { seconds, tookMs } = value as Record<string, unknown>;
  return isTime(seconds, maxNoteSeconds) && isTime(tookMs, maxNoteMs);
}

/** A hand-edited file can hold any number. A real note is shorter than a day, and its timeouts stop it. */
const maxNoteSeconds = 86_400;
const maxNoteMs = decodeTimeoutMs + transcribeTimeoutMs + maxExtraTranscribeMs;

function isTime(value: unknown, most: number): boolean {
  return typeof value === "number" && value > 0 && value <= most;
}

/** Never throws: a lost note only makes the next estimate a little worse. */
function savePastNotes(path: string, model: string, notes: readonly PastNote[]): void {
  try {
    writeFileAtomic(path, JSON.stringify({ ...readPastNotes(path), [model]: notes }));
  } catch {
    // The text of the note matters more than the estimate of the next one.
  }
}

/** The progress lines hide the real error, which `failure` reads from the last line. */
function withoutProgress(stderr: string): string {
  return stderr
    .split(/\r?\n/)
    .filter((line) => whisperShare(line) === null)
    .join("\n");
}

/** The header of the WAV file that ffmpeg writes, before the audio. */
const waveHeaderBytes = 44;

/** The length of the decoded note in seconds, or 0 when the file cannot be read. */
function audioSeconds(wave: string): number {
  try {
    return Math.max(0, statSync(wave).size - waveHeaderBytes) / waveBytesPerSecond;
  } catch {
    return 0;
  }
}

const removeTries = 5;
const removeRetryDelayMs = 200;

/**
 * Never throws: an error here would hide the real one. On Windows, a program that a timeout
 * stopped can still hold a file for a moment, so the delete tries again. Bun ignores the
 * `maxRetries` option of `rmSync`, and a wait inside it would block the event loop.
 */
export async function removeAudioFolder(folder: string): Promise<void> {
  for (let attempt = 1; attempt <= removeTries; attempt += 1) {
    if (removeFolder(folder)) return;
    if (attempt < removeTries) await Bun.sleep(removeRetryDelayMs);
  }
  // The next note deletes the folder (removeLeftAudio), so the audio does not stay for good.
}

/** One try. Returns false when the folder is still there. */
function removeFolder(folder: string): boolean {
  try {
    rmSync(folder, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * One note runs at a time, so every voice folder that exists now is left from an earlier note. Read aloud
 * runs one part at a time too, in folders of its own prefix. One try each: a folder that is still busy goes later.
 */
export function removeLeftAudio(root: string, prefix: "voice-" | "speech-"): void {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) if (name.startsWith(prefix)) removeFolder(join(root, name));
}

/** The program's own last line says why it failed, so the person can act without a terminal. */
export function failure(program: string, summary: string, stderr: string): EvaError {
  const help = missingLibraryHelp(program, stderr);
  if (help !== null) return new EvaError("process_failed", help);
  const lastLine = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .at(-1);
  return new EvaError("process_failed", lastLine === undefined ? `${summary}.` : `${summary}: ${lastLine}`);
}
