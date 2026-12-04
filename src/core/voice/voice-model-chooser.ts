/**
 * The voice model of this machine, as Settings shows it and changes it (#1236). A model that is
 * missing downloads in the background, so a phone sees its share and no proxy cuts a long request.
 * The page reads the share from the list.
 */
import { existsSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { ModelDownloadProgress } from "../engine-install/voice-install.ts";
import { findVoiceModel, voiceModelFolder, voiceModels, type VoiceModel, type VoiceModelId } from "./voice-models.ts";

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
}

export interface VoiceModelAnswer {
  readonly ok: boolean;
  readonly message: string;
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
      return { ok: true, message: `Voice notes now use the ${model.id} model.` };
    }
    if (!this.options.lock.take())
      return { ok: false, message: "Eva is installing another tool. Try again when it is done." };
    this.problem = null;
    this.download = { id: model.id, receivedBytes: 0, totalBytes: model.sizeBytes };
    this.running = this.options
      .download(model, path, (progress) => {
        this.download = { id: model.id, ...progress };
      })
      .then(() => this.options.saveModelPath(path))
      .catch((error: unknown) => {
        this.problem = this.options.redact(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        this.download = null;
        this.options.lock.release();
      });
    return { ok: true, message: `Eva downloads the ${model.id} model (${megabytes(model.sizeBytes)}).` };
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
    return join(voiceModelFolder(this.options.homeRoot), model.file);
  }
}

function samePath(left: string, right: string): boolean {
  const normal = (path: string): string => (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));
  return normal(left) === normal(right);
}

export function megabytes(bytes: number): string {
  return `${String(Math.round(bytes / 1_000_000))} MB`;
}
