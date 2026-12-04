/**
 * The whisper models that a person can choose in Settings (#1236). Each file comes from one fixed
 * commit of the whisper.cpp models on Hugging Face, checked against its checksum.
 */
import { join, resolve } from "node:path";

export type VoiceModelId = "base" | "small" | "large-v3-turbo";

export interface VoiceModel {
  readonly id: VoiceModelId;
  readonly file: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  /** How fast and how well it reads, next to the other models. Seconds change with the machine. */
  readonly hint: string;
}

/** A fixed commit, so a file never changes under its checksum. */
export const voiceModelSource =
  "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1";

/** The model that the Install voice notes button downloads. */
export const defaultVoiceModel: VoiceModel = {
  id: "base",
  file: "ggml-base.bin",
  sizeBytes: 147_951_465,
  sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
  hint: "Fastest. Makes many errors outside English.",
};

/** On a 4-core computer with no GPU, one 30-second note took about 13, 22 and 115 seconds. */
export const voiceModels: readonly VoiceModel[] = [
  defaultVoiceModel,
  {
    id: "small",
    file: "ggml-small-q5_1.bin",
    sizeBytes: 190_085_487,
    sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
    hint: "About 2 times slower than base. Much more accurate. The best choice for a computer with no GPU.",
  },
  {
    id: "large-v3-turbo",
    file: "ggml-large-v3-turbo-q5_0.bin",
    sizeBytes: 574_041_195,
    sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
    hint: "About 9 times slower than base. The most accurate. Use it with a GPU or Apple Silicon.",
  },
];

export function findVoiceModel(id: string): VoiceModel | null {
  return voiceModels.find((model) => model.id === id) ?? null;
}

/** The folder of the models in the instance's home. Each instance keeps its own. */
export function voiceModelFolder(homeRoot: string): string {
  return join(homeRoot, "voice");
}

/** The path of a listed model in the home. */
export function voiceModelPath(homeRoot: string, model: VoiceModel): string {
  return join(voiceModelFolder(homeRoot), model.file);
}

/** The listed model at this path, or null for a file of the person's own. */
export function listedModelAt(homeRoot: string, path: string): VoiceModel | null {
  return voiceModels.find((model) => samePath(path, voiceModelPath(homeRoot, model))) ?? null;
}

/** Windows paths ignore case. */
export function samePath(left: string, right: string): boolean {
  const normal = (path: string): string => (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));
  return normal(left) === normal(right);
}
