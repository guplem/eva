/**
 * The voice model of this machine, as Settings shows it and changes it (#1236). A model that is
 * missing downloads in the background, so a phone sees its share and no proxy cuts a long request.
 * The page reads the share from the list.
 */
import { existsSync, rmSync } from "node:fs";
import { basename } from "node:path";
import type { ModelDownloadProgress } from "../engine-install/voice-install.ts";
import {
  findVoiceModel,
  samePath,
  voiceModelPath,
  voiceModels,
  type VoiceModel,
  type VoiceModelId,
} from "./voice-models.ts";

export interface VoiceModelChooserOptions {
  readonly homeRoot: string;
  /** The model that voice notes use now, or null. */
  readonly modelPath: () => string | null;
  readonly saveModelPath: (path: string) => void;
  readonly download: (
    model: VoiceModel,
    path: string,
    onProgress: (progress: ModelDownloadProgress) => void,
  ) => Promise<void>;
  /** The lock of the tool installs: one download or install at a time. */
  readonly lock: { readonly take: () => boolean; readonly release: () => void };
  readonly redact: (text: string) => string;
  /** The voice programs that this Eva did not find, such as ffmpeg: a model alone does not turn voice notes on. */
  readonly missingPrograms: () => readonly string[];
  /** Deletes a model file; a test makes it fail. */
  readonly removeFile?: (path: string) => void;
}

export interface VoiceModelState {
  readonly id: VoiceModelId;
  readonly file: string;
  readonly sizeBytes: number;
  readonly hint: string;
  readonly onDisk: boolean;
  readonly inUse: boolean;
}

export interface VoiceModelsState {
  readonly models: readonly VoiceModelState[];
  /** The file name of a model in use that is not in the list, or null. Never its path: it holds a home folder. */
  readonly custom: string | null;
  readonly download: ({ readonly id: VoiceModelId } & ModelDownloadProgress) | null;
  /** Why the last download failed, until the next one starts. */
  readonly problem: string | null;
  readonly missingPrograms: readonly string[];
}

export interface VoiceModelAnswer {
  readonly ok: boolean;
  readonly message: string;
  /** True when a download started: the list then gives its share, and its problem if it fails. */
  readonly started?: true;
}

export class VoiceModelChooser {
  private readonly options: VoiceModelChooserOptions;
  private download: ({ readonly id: VoiceModelId } & ModelDownloadProgress) | null;
  private problem: string | null;
  private running: Promise<void>;

  constructor(options: VoiceModelChooserOptions) {
    this.options = options;
    this.download = null;
    this.problem = null;
    this.running = Promise.resolve();
  }

  list(): VoiceModelsState {
    const inUse = this.options.modelPath();
    const models = voiceModels.map((model) => ({
      id: model.id,
      file: model.file,
      sizeBytes: model.sizeBytes,
      hint: model.hint,
      onDisk: existsSync(this.pathOf(model)),
      inUse: inUse !== null && samePath(inUse, this.pathOf(model)),
    }));
    return {
      models,
      custom: inUse !== null && !models.some((model) => model.inUse) ? basename(inUse) : null,
      download: this.download,
      problem: this.problem,
      missingPrograms: this.options.missingPrograms(),
    };
  }

  /** Uses the model, after a download in the background when it is missing. */
  choose(id: string): VoiceModelAnswer {
    const model = findVoiceModel(id);
    if (model === null) return { ok: false, message: `Eva has no voice model named ${id}.` };
    if (this.download !== null)
      return { ok: false, message: `Eva is downloading the ${this.download.id} model. Wait until it is done.` };
    const path = this.pathOf(model);
    if (existsSync(path)) {
      this.options.saveModelPath(path);
      this.problem = null;
      return { ok: true, message: chosenText(model.id, this.options.missingPrograms()) };
    }
    if (!this.options.lock.take())
      return { ok: false, message: "Eva is installing another tool. Try again when it is done." };
    this.problem = null;
    this.download = { id: model.id, receivedBytes: 0, totalBytes: model.sizeBytes };
    // Inside a promise: a throw before the download starts must still free the lock.
    this.running = Promise.resolve()
      .then(() =>
        this.options.download(model, path, (progress) => {
          this.download = { id: model.id, ...progress };
        }),
      )
      .then(() => this.options.saveModelPath(path))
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
    return { ok: true, message: `Eva downloads the ${model.id} model (${megabytes(model.sizeBytes)}).`, started: true };
  }

  /** Deletes a listed model that voice notes do not use. Never a file outside the list. */
  remove(id: string): VoiceModelAnswer {
    const model = findVoiceModel(id);
    if (model === null) return { ok: false, message: `Eva has no voice model named ${id}.` };
    if (this.download?.id === model.id) return { ok: false, message: "Eva is downloading this model now." };
    const path = this.pathOf(model);
    const inUse = this.options.modelPath();
    if (inUse !== null && samePath(inUse, path))
      return { ok: false, message: "Voice notes use this model. Choose another one first." };
    try {
      (this.options.removeFile ?? ((file: string) => rmSync(file, { force: true })))(path);
    } catch (error) {
      // Windows keeps a file that a program still reads, such as a note that whisper reads now.
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EBUSY" || code === "EPERM")
        return { ok: false, message: "The system still uses the file. Try again in a moment." };
      throw error;
    }
    return { ok: true, message: `Deleted the ${model.id} model.` };
  }

  /** Resolves when the download that runs now ends. */
  idle(): Promise<void> {
    return this.running;
  }

  private pathOf(model: VoiceModel): string {
    return voiceModelPath(this.options.homeRoot, model);
  }
}

/** The words after a choice. Voice notes also need ffmpeg and whisper-cli. */
export function chosenText(id: VoiceModelId, missing: readonly string[]): string {
  if (missing.length === 0) return `Voice notes now use the ${id} model.`;
  return `Voice notes will use the ${id} model. They also need ${missing.join(" and ")}: press Install in the voice notes row of Versions.`;
}

function megabytes(bytes: number): string {
  return `${String(Math.round(bytes / 1_000_000))} MB`;
}
