/**
 * Read aloud on Eva's machine (#1253): Piper turns one part of an answer into WAV audio, so the voice does not
 * depend on the device. The page asks for one part at a time, and the next one while the first plays.
 *
 * `ProcessRunner` gives the output of a program as text, so Piper writes the audio to a file. The file lives in a
 * private temporary folder for the run and is deleted right after, even on a failure (lesson 123).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import { speechVoiceFiles, type SpeechVoice } from "./speech-voices.ts";
import { failure, removeAudioFolder, removeLeftAudio } from "./transcriber.ts";

export interface SpeakerOptions {
  /** Piper's program, or null when the machine has none. Read at each part, so an install needs no restart. */
  readonly piper: () => string | null;
  /** The instance's home, which holds the voices. */
  readonly homeRoot: string;
  readonly runner: ProcessRunner;
  readonly environment: Readonly<Record<string, string>>;
  /** A folder that only this instance uses, such as the instance's state folder. */
  readonly temporaryRoot: string;
}

/** The WAV audio of a text. A signal that aborts before the part's turn skips it. */
export type Speak = (text: string, voice: SpeechVoice, signal?: AbortSignal) => Promise<Uint8Array<ArrayBuffer>>;

/** A part is about 160 characters. A longer text is no part of a reading, and would hold the queue. */
export const maxSpokenCharacters = 1000;

/** Piper reads about 14 times faster than real time on a small computer with no GPU. */
const baseTimeoutMs = 30_000;
const timeoutMsPerCharacter = 50;

export function createSpeaker(options: SpeakerOptions): Speak {
  let queue: Promise<unknown> = Promise.resolve();
  return (text, voice, signal) => {
    const spoken = text.trim();
    if (spoken === "" || spoken.length > maxSpokenCharacters)
      return Promise.reject(
        new EvaError("request_failed", `A part to read must hold 1 to ${String(maxSpokenCharacters)} characters.`),
      );
    const run = queue.then(() => {
      // The page stopped reading, or moved on, before this part's turn.
      if (signal?.aborted === true) throw new EvaError("request_failed", "The page stopped reading before this part.");
      return speakOnce(options, spoken, voice);
    });
    queue = run.catch(() => undefined);
    return run;
  };
}

async function speakOnce(options: SpeakerOptions, text: string, voice: SpeechVoice): Promise<Uint8Array<ArrayBuffer>> {
  const piper = options.piper();
  if (piper === null)
    throw new EvaError("voice_unavailable", "Piper is not on this machine. Install it in Settings › Read aloud.");
  const files = speechVoiceFiles(options.homeRoot, voice);
  if (!existsSync(files.model) || !existsSync(files.config))
    throw new EvaError(
      "voice_unavailable",
      `The voice ${voice.id} is not on this machine. Download it in Settings › Read aloud.`,
    );
  // A new instance has no state folder until it saves its first file.
  mkdirSync(options.temporaryRoot, { recursive: true });
  removeLeftAudio(options.temporaryRoot, "speech-");
  const folder = mkdtempSync(join(options.temporaryRoot, "speech-"));
  try {
    const wave = join(folder, "part.wav");
    const result = await options.runner.run([piper, "--model", files.model, "--output_file", wave], {
      cwd: folder,
      environment: options.environment,
      stdin: text,
      timeoutMs: baseTimeoutMs + text.length * timeoutMsPerCharacter,
    });
    if (result.exitCode !== 0) throw failure("piper", "Piper could not read the text", result.stderr);
    return new Uint8Array(readFileSync(wave));
  } finally {
    await removeAudioFolder(folder);
  }
}
