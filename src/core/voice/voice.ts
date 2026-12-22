/**
 * Voice notes to text, and answers read aloud, with the programs and the models of this machine.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { baseEnvironmentAllowlist, buildChildEnvironment, type EnvironmentMap } from "../../shared/environment.ts";
import { EvaError, isEvaError } from "../../shared/errors.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import type { InstallLock } from "../engine-install/install-lock.ts";
import type { ToolInstallResult } from "../engine-install/tools.ts";
import {
  installFfmpeg,
  installPiper,
  installSpeechVoice,
  installVoiceModel,
  installWhisper,
  ownVoicePrograms,
  piperHasBuild,
  voiceProgramFound,
  type VoiceInstallInputs,
  type VoicePart,
  type VoiceProgramPlaces,
} from "../engine-install/voice-install.ts";
import type { EvaConfig, HomePaths } from "../settings/home.ts";
import type { LiveSettings } from "../settings/live-settings.ts";
import { defaultVoiceModelPath } from "../settings/machine-defaults.ts";
import type { ToolPlaces } from "../tool-versions.ts";
import { noteWait, type NoteFacts, type NoteWait } from "./note-wait.ts";
import { createSpeaker, type Speak } from "./speaker.ts";
import { SpeechVoiceChooser } from "./speech-voice-chooser.ts";
import { findSpeechVoice } from "./speech-voices.ts";
import { createTranscriber, type Transcribe } from "./transcriber.ts";
import { VoiceModelChooser } from "./voice-model-chooser.ts";
import { listedModelAt } from "./voice-models.ts";

export interface VoiceOptions {
  readonly paths: HomePaths;
  /** The voice settings at the start: the programs that `main.ts` found. */
  readonly startVoice: EvaConfig["voice"];
  readonly live: LiveSettings;
  readonly runner: ProcessRunner;
  readonly gitEnvironment: Readonly<Record<string, string>>;
  /** The environment Eva started with. Child processes only get its allowlisted part. */
  readonly processEnvironment: EnvironmentMap;
  readonly now: () => Date;
  readonly redact: (text: string) => string;
  /** The lock of the tool installs: one download or install at a time. */
  readonly lock: InstallLock;
  /** True while a chat runs a turn, a Thing of Eva runs, or `claude update` runs. */
  readonly workRuns: () => boolean;
  readonly installInputs: () => VoiceInstallInputs;
  /** The parts of voice notes that the machine lacks now. */
  readonly missingParts: () => Promise<readonly VoicePart[]>;
  readonly toolPlaces?: Pick<ToolPlaces, "platform" | "userHome">;
  /** The processor. Default: this machine's. */
  readonly arch?: string;
  /** Where Eva looks for ffmpeg and whisper-cli; a test gives a fake PATH. Default: this machine. */
  readonly programPlaces?: VoiceProgramPlaces;
}

export class Voice {
  private readonly options: VoiceOptions;
  /** Turns a voice note into text; it fails with `voice_unavailable` until a whisper model is set. */
  readonly transcribe: Transcribe;
  /** The voice model of this machine, as Settings shows it and changes it (#1236). */
  readonly models: VoiceModelChooser;
  /** The Piper voices of this machine, as the Read aloud card shows them and changes them (#1253). */
  readonly speechVoices: SpeechVoiceChooser;
  private readonly speak: Speak;
  /** The facts of each voice note that a web page follows, by the id that the page gave (#1303). */
  private readonly followedVoiceNotes: Map<string, NoteFacts>;
  /** One note at a time, with the model that the live settings name. */
  private readonly transcriber: Transcribe;

  constructor(options: VoiceOptions) {
    this.options = options;
    this.followedVoiceNotes = new Map();
    // The programs come from the start, where `main.ts` finds them. The model comes from the live settings.
    this.transcriber = createTranscriber({
      tools: () => ({ ...options.startVoice, modelPath: this.modelInUse() ?? "" }),
      runner: options.runner,
      environment: options.gitEnvironment,
      temporaryRoot: options.paths.stateFolder,
      now: () => options.now().getTime(),
    });
    this.transcribe = (audio) => this.transcribeNote(audio);
    this.models = new VoiceModelChooser({
      homeRoot: options.paths.root,
      modelPath: () => this.modelInUse(),
      saveModelPath: (path) => options.live.update({ voice: { modelPath: path } }),
      download: (model, path, onProgress) => installVoiceModel(path, options.installInputs(), { model, onProgress }),
      lock: options.lock,
      redact: (text) => options.redact(text),
      missingPrograms: () => this.missingPrograms(),
    });
    this.speechVoices = new SpeechVoiceChooser({
      homeRoot: options.paths.root,
      chosen: () => options.live.config.speech.voices,
      saveChosen: (voices) => options.live.update({ speech: { voices } }),
      download: (voice, onProgress) =>
        installSpeechVoice(options.paths.root, voice, options.installInputs(), onProgress),
      lock: options.lock,
      redact: (text) => options.redact(text),
      piperFound: () => this.piperProgram() !== null,
      piperBuilt: piperHasBuild(options.toolPlaces?.platform ?? process.platform, options.arch ?? process.arch),
    });
    // Piper reads no secret and reaches no network, so it gets the base environment only.
    this.speak = createSpeaker({
      piper: () => this.piperProgram(),
      homeRoot: options.paths.root,
      runner: options.runner,
      environment: buildChildEnvironment(options.processEnvironment, baseEnvironmentAllowlist),
      temporaryRoot: options.paths.stateFolder,
    });
  }

  /**
   * Turns a voice note into text on this machine. Throws `voice_unavailable` with no whisper model.
   * With a `noteId`, `noteWait` tells the progress of this note until it ends (#1303).
   */
  async transcribeNote(audio: Uint8Array, noteId: string | null = null): Promise<string> {
    if (this.modelInUse() === null)
      throw new EvaError(
        "voice_unavailable",
        "Voice notes are not set up on this machine. Open Settings, then Updates, and press Install voice notes.",
      );
    if (noteId === null) return (await this.transcriber(audio)).trim();
    const notes = this.followedVoiceNotes;
    notes.set(noteId, { startedAtMs: null, expectedMs: null, whisperShare: null, whisperAtMs: null });
    try {
      const text = await this.transcriber(audio, (fact) => {
        const facts = notes.get(noteId);
        if (facts !== undefined) notes.set(noteId, { ...facts, ...fact });
      });
      return text.trim();
    } finally {
      notes.delete(noteId);
    }
  }

  /** How far a followed voice note is, or null when no note with this id runs. */
  noteWait(noteId: string): NoteWait | null {
    const facts = this.followedVoiceNotes.get(noteId);
    return facts === undefined ? null : noteWait(facts, this.options.now().getTime());
  }

  /**
   * The WAV audio of one part of an answer, with the voice that the card names, else the voice of the language.
   * A language with no voice starts its download, so a later part reads with it.
   * It fails with `voice_unavailable` when this machine has no voice for it, so the page reads that part itself.
   */
  speakText(
    text: string,
    choice: { readonly language?: string; readonly voice?: string },
    signal?: AbortSignal,
  ): Promise<Uint8Array<ArrayBuffer>> {
    if (choice.voice !== undefined) {
      const named = findSpeechVoice(choice.voice);
      if (named === null)
        return Promise.reject(new EvaError("request_failed", `Eva has no voice named ${choice.voice}.`));
      return this.speak(text, named, signal);
    }
    const voice = choice.language === undefined ? null : this.speechVoices.voiceToRead(choice.language);
    if (voice === null)
      return Promise.reject(
        new EvaError("voice_unavailable", "This computer has no voice for this language yet. Choose one in Settings."),
      );
    return this.speak(text, voice, signal);
  }

  /** Installs Piper for read aloud, from the Read aloud card or the Versions row. A failure gives the reason. */
  async installReadAloud(): Promise<ToolInstallResult> {
    if (this.options.lock.taken)
      return { ok: false, message: "Eva is installing another tool. Try again when it is done." };
    // No chat runs Piper, so the install does not wait for the turns to end.
    this.options.lock.take();
    try {
      await installPiper(this.options.installInputs());
      return { ok: true, message: "Installed Piper. Download a voice to read aloud on this computer." };
    } catch (error) {
      if (!isEvaError(error, "engine_install_failed")) throw error;
      return { ok: false, message: this.options.redact(error.message) };
    } finally {
      this.options.lock.release();
    }
  }

  /**
   * Installs each part of voice notes that the machine lacks, so voice notes need no terminal.
   * Never while work runs, as for the other tools. A failure gives the steps by hand.
   */
  async installNotes(): Promise<ToolInstallResult> {
    if (this.options.lock.taken)
      return { ok: false, message: "Eva is installing another tool. Try again when it is done." };
    if (this.options.workRuns())
      return {
        ok: false,
        message: "Eva installs voice notes when no chat runs a turn. Try again when your chats are done.",
      };
    this.options.lock.take();
    try {
      const missing = await this.options.missingParts();
      const inputs = this.options.installInputs();
      if (missing.includes("ffmpeg")) await installFfmpeg(inputs);
      if (missing.includes("whisper-cli")) await installWhisper(inputs);
      // A listed model that went away comes back as itself, never as base under its name.
      const modelPath = this.modelPath();
      const model = listedModelAt(this.options.paths.root, modelPath);
      if (missing.includes("speech model")) await installVoiceModel(modelPath, inputs, model === null ? {} : { model });
      return { ok: true, message: "Installed voice notes. Press Restart Eva to turn them on." };
    } catch (error) {
      if (!isEvaError(error, "engine_install_failed")) throw error;
      return { ok: false, message: this.options.redact(error.message) };
    } finally {
      this.options.lock.release();
    }
  }

  /** The configured model, or where the machine default looks for it. */
  modelPath(): string {
    return this.modelInUse() ?? defaultVoiceModelPath(this.options.paths.root);
  }

  /**
   * True when the model file and both programs are here. A program can still fail to start, such
   * as whisper-cli without its OpenMP library, and the note then names the fix. A model chosen in
   * Settings applies at once, but the programs come from the start, so a new install needs a restart.
   */
  notesOn(): boolean {
    const model = this.modelInUse();
    return model !== null && existsSync(model) && this.missingPrograms().length === 0;
  }

  /** The voice programs that the start found nowhere: a path that does not exist, or a name not on the PATH. */
  private missingPrograms(): ("ffmpeg" | "whisper-cli")[] {
    const { ffmpegExecutable, whisperExecutable } = this.options.startVoice;
    const places = this.options.programPlaces ?? { which: (name: string) => Bun.which(name), exists: existsSync };
    const found = (program: string): boolean => voiceProgramFound(program, places);
    return [
      ...(found(ffmpegExecutable) ? [] : (["ffmpeg"] as const)),
      ...(found(whisperExecutable) ? [] : (["whisper-cli"] as const)),
    ];
  }

  /** The model that voice notes use now, or null: a model chosen in Settings applies at once. */
  private modelInUse(): string | null {
    return this.options.live.config.voice.modelPath;
  }

  /**
   * Piper: the program that the settings name, else Eva's own copy, never the PATH. Read at each part, so
   * an install from the Read aloud card needs no restart. Null when the machine has none.
   */
  private piperProgram(): string | null {
    const places = this.options.programPlaces ?? { which: (name: string) => Bun.which(name), exists: existsSync };
    const own = ownVoicePrograms(
      this.options.toolPlaces?.platform ?? process.platform,
      this.options.toolPlaces?.userHome ?? homedir(),
      this.options.processEnvironment,
    ).piper;
    // Never a bare `piper` from the PATH: on a Linux desktop it is often a mouse settings program.
    const configured = this.options.live.config.speech.piperExecutable;
    if (configured === null) return places.exists(own) ? own : null;
    return voiceProgramFound(configured, places) ? configured : null;
  }
}
