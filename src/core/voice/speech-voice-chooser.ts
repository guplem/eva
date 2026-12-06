/**
 * The Piper voices of this machine, as the Read aloud card shows them and changes them (#1253). A missing voice
 * downloads in the background, so a phone sees its share and no proxy cuts a long request. Each language uses its
 * chosen voice, else its first voice on the disk, so a person who downloads one voice needs no other step.
 */
import { existsSync, rmSync } from "node:fs";
import { baseLanguage } from "../../shared/read-aloud.ts";
import type { SpeechVoiceProgress } from "../engine-install/voice-install.ts";
import { findSpeechVoice, speechVoiceFiles, speechVoices, speechVoicesOf, type SpeechVoice } from "./speech-voices.ts";

export interface SpeechVoiceChooserOptions {
  readonly homeRoot: string;
  /** The chosen voice of each language, such as `{ es: "es_ES-davefx-medium" }`. A machine setting. */
  readonly chosen: () => Readonly<Record<string, string | undefined>>;
  readonly saveChosen: (chosen: Readonly<Record<string, string | undefined>>) => void;
  readonly download: (voice: SpeechVoice, onProgress: (progress: SpeechVoiceProgress) => void) => Promise<void>;
  /** The lock of the tool installs: one download or install at a time. */
  readonly lock: { readonly take: () => boolean; readonly release: () => void };
  readonly redact: (text: string) => string;
  readonly piperFound: () => boolean;
  /** False when Piper has no build for this computer. */
  readonly piperBuilt?: boolean;
}

export interface SpeechVoiceState {
  readonly id: string;
  readonly language: string;
  readonly name: string;
  readonly gender: SpeechVoice["gender"];
  /** The model and its settings together. */
  readonly sizeBytes: number;
  readonly onDisk: boolean;
  /** True for the voice that reads its language now. */
  readonly inUse: boolean;
}

export interface SpeechVoicesState {
  /** False when Piper has no build for this computer: the page then offers no install and no voice. */
  readonly supported: boolean;
  /** True when Piper is on this machine. */
  readonly piper: boolean;
  readonly voices: readonly SpeechVoiceState[];
  readonly download: ({ readonly id: string } & SpeechVoiceProgress) | null;
  /** Why the last download failed, until the next one starts. */
  readonly problem: string | null;
}

export interface SpeechVoiceAnswer {
  readonly ok: boolean;
  readonly message: string;
  /** True when a download started: the list then gives its share, and its problem if it fails. */
  readonly started?: true;
}

export class SpeechVoiceChooser {
  private readonly options: SpeechVoiceChooserOptions;
  private download: ({ readonly id: string } & SpeechVoiceProgress) | null;
  private problem: string | null;
  private running: Promise<void>;

  constructor(options: SpeechVoiceChooserOptions) {
    this.options = options;
    this.download = null;
    this.problem = null;
    this.running = Promise.resolve();
  }

  list(): SpeechVoicesState {
    const voices = speechVoices.map((voice) => ({
      id: voice.id,
      language: voice.language,
      name: voice.name,
      gender: voice.gender,
      sizeBytes: voice.model.sizeBytes + voice.config.sizeBytes,
      onDisk: this.onDisk(voice),
      inUse: this.voiceFor(voice.language)?.id === voice.id,
    }));
    return {
      supported: this.options.piperBuilt ?? true,
      piper: this.options.piperFound(),
      voices,
      download: this.download,
      problem: this.problem,
    };
  }

  /** The voice that reads a language, such as `es` or `pt-BR`, or null when the machine has none. */
  voiceFor(language: string): SpeechVoice | null {
    const onDisk = speechVoicesOf(language).filter((voice) => this.onDisk(voice));
    const chosen = this.options.chosen()[baseLanguage(language)];
    return onDisk.find((voice) => voice.id === chosen) ?? onDisk[0] ?? null;
  }

  /**
   * The voice that reads a part, as `voiceFor`. A language with no voice on the disk starts the download of its first
   * voice, so the first reading needs no visit to Settings (#1269). The browser's voice reads it until the end.
   * Never after a failed download, which would start again at each part, and never for a language with a choice:
   * the person deleted its voice on purpose, such as to free space.
   */
  voiceToRead(language: string): SpeechVoice | null {
    const voice = this.voiceFor(language);
    if (voice !== null) return voice;
    const first = speechVoicesOf(language)[0];
    const chosen = this.options.chosen()[baseLanguage(language)];
    const canStart =
      this.download === null && this.problem === null && chosen === undefined && this.options.piperFound();
    if (first !== undefined && canStart) this.choose(first.id);
    return null;
  }

  /** Uses the voice for its language, after a download in the background when it is missing. */
  choose(id: string): SpeechVoiceAnswer {
    const voice = findSpeechVoice(id);
    if (voice === null) return { ok: false, message: `Eva has no voice named ${id}.` };
    if (this.download !== null)
      return { ok: false, message: `Eva is downloading the voice ${this.download.id}. Wait until it is done.` };
    if (this.onDisk(voice)) {
      this.save(voice);
      this.problem = null;
      return { ok: true, message: `Read aloud now uses ${voice.name} for this language.` };
    }
    if (!this.options.lock.take())
      return { ok: false, message: "Eva is installing another tool. Try again when it is done." };
    this.problem = null;
    const totalBytes = voice.model.sizeBytes + voice.config.sizeBytes;
    this.download = { id: voice.id, receivedBytes: 0, totalBytes };
    // Inside a promise: a throw before the download starts must still free the lock.
    this.running = Promise.resolve()
      .then(() =>
        this.options.download(voice, (progress) => {
          this.download = { id: voice.id, ...progress };
        }),
      )
      .then(() => this.save(voice))
      .catch((error: unknown) => {
        this.problem = this.options.redact(error instanceof Error ? error.message : String(error));
      })
      .catch(() => {
        this.problem = "The download failed.";
      })
      .finally(() => {
        this.download = null;
        this.options.lock.release();
      });
    return { ok: true, message: `Eva downloads the voice ${voice.name} (${megabytes(totalBytes)}).`, started: true };
  }

  /** Deletes the two files of a listed voice. Never a file outside the list. */
  remove(id: string): SpeechVoiceAnswer {
    const voice = findSpeechVoice(id);
    if (voice === null) return { ok: false, message: `Eva has no voice named ${id}.` };
    if (this.download?.id === voice.id) return { ok: false, message: "Eva is downloading this voice now." };
    if (!this.onDisk(voice)) return { ok: false, message: "This voice is not on this machine." };
    const files = speechVoiceFiles(this.options.homeRoot, voice);
    try {
      // The model goes first: a voice with no model is not on the disk, even when its settings stay.
      rmSync(files.model, { force: true });
      rmSync(files.config, { force: true });
    } catch (error) {
      // Windows keeps a file that a program still reads, such as a part that Piper reads now.
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EBUSY" || code === "EPERM")
        return { ok: false, message: "The system still uses the file. Try again in a moment." };
      throw error;
    }
    // The choice stays: a language whose chosen voice is gone reads with its first voice on the disk.
    return { ok: true, message: `Deleted the voice ${voice.name}.` };
  }

  /** Resolves when the download that runs now ends. */
  idle(): Promise<void> {
    return this.running;
  }

  private save(voice: SpeechVoice): void {
    this.options.saveChosen({ ...this.options.chosen(), [voice.language]: voice.id });
  }

  private onDisk(voice: SpeechVoice): boolean {
    const files = speechVoiceFiles(this.options.homeRoot, voice);
    return existsSync(files.model) && existsSync(files.config);
  }
}

function megabytes(bytes: number): string {
  return `${String(Math.round(bytes / 1_000_000))} MB`;
}
