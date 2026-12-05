/**
 * Installs what voice notes need: ffmpeg, whisper.cpp and a whisper model. So the person turns
 * voice notes on with one button, also from a phone. ffmpeg and whisper.cpp come from the builds
 * of their GitHub releases, checked against the checksum that GitHub keeps for each file. The
 * model comes from Hugging Face, checked against a fixed checksum. No install needs an administrator.
 *
 * Read aloud on Eva's machine (#1253) needs Piper and a voice. Piper's project is archived, and its
 * last release lists no checksums, so each build is pinned here with its own.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, posix, win32 } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { speechVoiceFiles, speechVoiceSource, type SpeechVoice } from "../voice/speech-voices.ts";
import { defaultVoiceModel, voiceModelSource, type VoiceModel } from "../voice/voice-models.ts";
import {
  download,
  linkForTerminal,
  messageOf,
  replaceFolder,
  run,
  windowsTar,
  type EngineInstallInputs,
} from "./engine-install.ts";

export interface VoiceInstallInputs extends EngineInstallInputs {
  /** GitHub's API answer for the ffmpeg builds; a test points it at a fake server. */
  readonly ffmpegReleaseUrl?: string;
  /** GitHub's API list of the recent whisper.cpp releases; a test points it at a fake server. */
  readonly whisperReleaseUrl?: string;
  /** The folder of the whisper model downloads; a test points it at a fake server. */
  readonly voiceModelSource?: string;
  /** The checksum of each model download; a test gives the checksum of its fake model. */
  readonly voiceModelSha256?: string;
  /** How long a model download may receive nothing before it stops; a test makes it short. */
  readonly voiceModelQuietMs?: number;
  /** The folder of the Piper builds; a test points it at a fake server. */
  readonly piperReleaseUrl?: string;
  /** The checksum of the Piper build; a test gives the checksum of its fake archive. */
  readonly piperSha256?: string;
  /** The folder of the Piper voices; a test points it at a fake server. */
  readonly speechVoiceSource?: string;
  /** The checksum of each voice file; a test gives the checksum of its fake file. */
  readonly speechVoiceSha256?: string;
}

/** The bytes of a model download so far. */
export interface ModelDownloadProgress {
  readonly receivedBytes: number;
  readonly totalBytes: number;
}

export interface VoiceModelChoice {
  /** The model to download. The default is the one that the install button downloads. */
  readonly model?: VoiceModel;
  readonly onProgress?: (progress: ModelDownloadProgress) => void;
}

/** The parts of voice notes, as the Updates page names them. */
export type VoicePart = "ffmpeg" | "whisper-cli" | "speech model";

export interface VoicePrograms {
  readonly ffmpeg: string;
  readonly whisper: string;
  readonly piper: string;
}

const defaultFfmpegReleaseUrl = "https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/tags/latest";
// The list, not the latest release: since v1.9.3, each whisper.cpp version holds no files, and a
// build release marked as a pre-release (such as b5454) holds the programs.
const defaultWhisperReleaseUrl = "https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=30";
const commandTimeoutMs = 5 * 60_000;
/**
 * A model can be 574 MB, so a fixed time for the whole download fails on a slow line. The
 * download stops only when no data comes for this long.
 */
const modelQuietMs = 60_000;

/** The release names each system and processor in its own words. */
const ffmpegBuilds: Readonly<Record<string, string>> = {
  "linux-x64": "ffmpeg-master-latest-linux64-gpl.tar.xz",
  "linux-arm64": "ffmpeg-master-latest-linuxarm64-gpl.tar.xz",
  "win32-x64": "ffmpeg-master-latest-win64-gpl.zip",
  "win32-arm64": "ffmpeg-master-latest-winarm64-gpl.zip",
};
const whisperBuilds: Readonly<Record<string, string>> = {
  "linux-x64": "whisper-bin-ubuntu-x64.tar.gz",
  "linux-arm64": "whisper-bin-ubuntu-arm64.tar.gz",
  "win32-x64": "whisper-bin-x64.zip",
  "win32-arm64": "whisper-bin-win-cpu-arm64.zip",
};

/**
 * Piper 2023.11.14-2, the last release with ready builds. Each build holds the program, its libraries and the
 * espeak-ng data, in one folder.
 */
const defaultPiperReleaseUrl = "https://github.com/rhasspy/piper/releases/download/2023.11.14-2";
const piperBuilds: Readonly<Record<string, { readonly file: string; readonly sha256: string }>> = {
  "linux-x64": {
    file: "piper_linux_x86_64.tar.gz",
    sha256: "a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992",
  },
  "linux-arm64": {
    file: "piper_linux_aarch64.tar.gz",
    sha256: "fea0fd2d87c54dbc7078d0f878289f404bd4d6eea6e7444a77835d1537ab88eb",
  },
  "win32-x64": {
    file: "piper_windows_amd64.zip",
    sha256: "f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea",
  },
};

/** True when Piper has a ready build for this computer. On another one, Eva reads only with the browser's voice. */
export function piperHasBuild(platform: NodeJS.Platform, arch: string): boolean {
  return piperBuilds[`${platform}-${arch}`] !== undefined;
}

type ProgramFolder = "ffmpeg" | "whisper.cpp" | "piper";

/** The folder of Eva's own copy of a voice program. Every Eva on the computer shares it. */
function ownFolder(
  name: ProgramFolder,
  platform: NodeJS.Platform,
  homeFolder: string,
  environment: Readonly<Record<string, string | undefined>>,
): string {
  if (platform !== "win32") return posix.join(homeFolder, ".local", "lib", name);
  return win32.join(environment["LOCALAPPDATA"] ?? win32.join(homeFolder, "AppData", "Local"), "Programs", name);
}

/** Eva's own ffmpeg and whisper-cli, where her install puts them. */
export function ownVoicePrograms(
  platform: NodeJS.Platform,
  homeFolder: string,
  environment: Readonly<Record<string, string | undefined>>,
): VoicePrograms {
  const path = platform === "win32" ? win32 : posix;
  const exe = platform === "win32" ? ".exe" : "";
  return {
    ffmpeg: path.join(ownFolder("ffmpeg", platform, homeFolder, environment), "bin", `ffmpeg${exe}`),
    whisper: path.join(ownFolder("whisper.cpp", platform, homeFolder, environment), `whisper-cli${exe}`),
    piper: path.join(ownFolder("piper", platform, homeFolder, environment), `piper${exe}`),
  };
}

export interface VoiceProgramPlaces {
  readonly which: (name: string) => string | null;
  readonly exists: (path: string) => boolean;
}

/**
 * The program to run: a path that the settings name, else the name on the PATH, else Eva's own
 * copy. A service keeps the PATH of its install, which never has Eva's own folder on Windows.
 */
export function locateVoiceProgram(configured: string, own: string, places: VoiceProgramPlaces): string {
  if (/[\\/]/.test(configured) || places.which(configured) !== null) return configured;
  return places.exists(own) ? own : configured;
}

/** True when the program is here: a path that exists, or a name on the PATH. */
export function voiceProgramFound(program: string, places: VoiceProgramPlaces): boolean {
  return /[\\/]/.test(program) ? places.exists(program) : places.which(program) !== null;
}

/** What a person does to set up voice notes by hand. */
export function voiceInstallSteps(): string {
  return "To set up voice notes by hand, see https://github.com/guplem/eva/blob/main/docs/guide/reference.md#optional-features.";
}

/**
 * Why a voice program could not start, when the system lacks a library that it needs, else null.
 * The whisper.cpp build needs the OpenMP library (libgomp), and Ubuntu Server does not have it.
 * Only an administrator adds a library, so the text gives the command.
 */
export function missingLibraryHelp(program: string, stderr: string): string | null {
  const library = /error while loading shared libraries: ([^:\s]+)/.exec(stderr)?.[1];
  if (library === undefined) return null;
  const add = library.startsWith("libgomp.")
    ? "On Ubuntu, run `sudo apt-get update && sudo apt-get install libgomp1`."
    : "Install it with the package manager of the system.";
  return `${program} cannot start: this computer lacks the library ${library}. ${add} Then try again.`;
}

/** Installs ffmpeg and returns Eva's own copy. Throws EvaError `engine_install_failed` with the steps. */
export async function installFfmpeg(inputs: VoiceInstallInputs): Promise<string> {
  const program = ownVoicePrograms(inputs.platform, inputs.homeFolder, inputs.environment).ffmpeg;
  await installStep("ffmpeg", async () => {
    const release = await readRelease(inputs.ffmpegReleaseUrl ?? defaultFfmpegReleaseUrl);
    const archive = buildName(ffmpegBuilds, "ffmpeg", inputs);
    const exe = inputs.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
    // The archive holds bin/ffmpeg in a folder named after the archive.
    await installArchive(releaseAsset(release, archive, "ffmpeg"), archive, "ffmpeg", inputs, (folder) =>
      existsSync(pathOf(inputs).join(folder, "bin", exe)),
    );
  });
  if (inputs.platform !== "win32") linkForTerminal(program, inputs.homeFolder, "ffmpeg");
  return program;
}

/** Installs whisper-cli and returns Eva's own copy. Throws EvaError `engine_install_failed` with the steps. */
export async function installWhisper(inputs: VoiceInstallInputs): Promise<string> {
  const program = ownVoicePrograms(inputs.platform, inputs.homeFolder, inputs.environment).whisper;
  await installStep("whisper.cpp", async () => {
    const archive = buildName(whisperBuilds, "whisper.cpp", inputs);
    const release = newestWithFile(await readReleases(inputs.whisperReleaseUrl ?? defaultWhisperReleaseUrl), archive);
    const exe = inputs.platform === "win32" ? "whisper-cli.exe" : "whisper-cli";
    // The program finds its libraries next to it, so the whole folder moves.
    await installArchive(releaseAsset(release, archive, "whisper.cpp"), archive, "whisper.cpp", inputs, (folder) =>
      existsSync(pathOf(inputs).join(folder, exe)),
    );
    // Start the program once, so a missing library shows now and not on the first voice note.
    if (inputs.platform !== "win32") {
      const started = await inputs.runner.run([program, "--help"], {
        cwd: inputs.homeFolder,
        environment: inputs.environment,
        timeoutMs: commandTimeoutMs,
      });
      const help = missingLibraryHelp("whisper-cli", started.stderr);
      if (help !== null) throw new Error(help);
    }
  });
  if (inputs.platform !== "win32") linkForTerminal(program, inputs.homeFolder, "whisper-cli");
  return program;
}

/** Installs Piper and returns Eva's own copy. Throws EvaError `engine_install_failed` with the steps. */
export async function installPiper(inputs: VoiceInstallInputs): Promise<string> {
  const program = ownVoicePrograms(inputs.platform, inputs.homeFolder, inputs.environment).piper;
  await installStep("Piper", async () => {
    const build = piperBuilds[`${inputs.platform}-${inputs.arch}`];
    if (build === undefined) throw new Error(`Piper has no build for ${inputs.platform} on ${inputs.arch}.`);
    const exe = inputs.platform === "win32" ? "piper.exe" : "piper";
    // The program finds its libraries and its espeak-ng data next to it, so the whole folder moves.
    await installArchive(
      {
        url: `${inputs.piperReleaseUrl ?? defaultPiperReleaseUrl}/${build.file}`,
        sha256: inputs.piperSha256 ?? build.sha256,
      },
      build.file,
      "piper",
      inputs,
      // The archive's top folder is also named piper, so only a file counts.
      (folder) => isFile(pathOf(inputs).join(folder, exe)),
    );
    // Start the program once, so a missing library shows now and not at the first reading.
    if (inputs.platform !== "win32") {
      const started = await inputs.runner.run([program, "--help"], {
        cwd: inputs.homeFolder,
        environment: inputs.environment,
        timeoutMs: commandTimeoutMs,
      });
      const help = missingLibraryHelp("piper", started.stderr);
      if (help !== null) throw new Error(help);
    }
  });
  return program;
}

/** The bytes of a voice download so far, for both of its files. */
export type SpeechVoiceProgress = ModelDownloadProgress;

/**
 * Downloads the two files of a Piper voice to the speech folder of the instance. Both pass their checksum before
 * either takes its place, and the model goes last: a voice with a model is whole.
 */
export async function installSpeechVoice(
  homeRoot: string,
  voice: SpeechVoice,
  inputs: VoiceInstallInputs,
  onProgress?: (progress: SpeechVoiceProgress) => void,
): Promise<void> {
  const files = speechVoiceFiles(homeRoot, voice);
  const source = inputs.speechVoiceSource ?? speechVoiceSource;
  const totalBytes = voice.config.sizeBytes + voice.model.sizeBytes;
  const partials = [`${files.config}.download`, `${files.model}.download`] as const;
  await installStep(`the voice ${voice.id}`, async () => {
    await saving(() => mkdirSync(dirname(files.model), { recursive: true }));
    try {
      let before = 0;
      for (const [file, partial] of [
        [voice.config, partials[0]],
        [voice.model, partials[1]],
      ] as const) {
        const done = before;
        const hash = await downloadToFile(
          `${source}/${encodeURI(file.path)}`,
          partial,
          file.sizeBytes,
          inputs.voiceModelQuietMs ?? modelQuietMs,
          (progress) => onProgress?.({ receivedBytes: done + progress.receivedBytes, totalBytes }),
        );
        if (hash !== (inputs.speechVoiceSha256 ?? file.sha256))
          throw new Error("The download does not match its checksum, so Eva saved nothing.");
        before += file.sizeBytes;
      }
      await saving(() => renameHeldFile(partials[0], files.config));
      await saving(() => renameHeldFile(partials[1], files.model));
      onProgress?.({ receivedBytes: totalBytes, totalBytes });
    } finally {
      for (const partial of partials) removeQuietly(partial);
    }
  });
}

/** Downloads a whisper model to `modelPath`. Throws EvaError `engine_install_failed` with the steps. */
export async function installVoiceModel(
  modelPath: string,
  inputs: VoiceInstallInputs,
  choice: VoiceModelChoice = {},
): Promise<void> {
  const model = choice.model ?? defaultVoiceModel;
  await installStep("the speech model", async () => {
    // The model path comes from this machine's settings, so it takes this machine's separators.
    await saving(() => mkdirSync(dirname(modelPath), { recursive: true }));
    // A half-written model must never look ready.
    const partial = `${modelPath}.download`;
    try {
      const hash = await downloadToFile(
        `${inputs.voiceModelSource ?? voiceModelSource}/${model.file}`,
        partial,
        model.sizeBytes,
        inputs.voiceModelQuietMs ?? modelQuietMs,
        choice.onProgress,
      );
      if (hash !== (inputs.voiceModelSha256 ?? model.sha256))
        throw new Error("The download does not match its checksum, so Eva saved nothing.");
      await saving(() => renameHeldFile(partial, modelPath));
    } finally {
      removeQuietly(partial);
    }
  });
}

/**
 * Writes each part of the download to the file as it comes, and returns the checksum. A model can
 * be larger than the free memory of a small computer, so the whole file never sits in memory.
 */
async function downloadToFile(
  url: string,
  file: string,
  listedBytes: number,
  quietMs: number,
  onProgress?: (progress: ModelDownloadProgress) => void,
): Promise<string> {
  const stop = new AbortController();
  let quiet = setTimeout(() => stop.abort(), quietMs);
  const hash = createHash("sha256");
  let sink: ReturnType<ReturnType<typeof Bun.file>["writer"]> | null = null;
  try {
    const response = await fetch(url, { signal: stop.signal });
    if (!response.ok || response.body === null) {
      void response.body?.cancel();
      throw new DownloadRefused(`The download failed (${String(response.status)}).`);
    }
    // The writer does not empty a file. A file left by a stopped download can be longer, and its tail would stay.
    sink = await saving(() => {
      rmSync(file, { force: true });
      return Bun.file(file).writer();
    });
    // A compressed reply gives the length of the compressed bytes, so only a plain one is trusted.
    const length = Number(response.headers.get("content-length"));
    const totalBytes =
      !response.headers.has("content-encoding") && Number.isFinite(length) && length > 0 ? length : listedBytes;
    let receivedBytes = 0;
    for await (const part of response.body) {
      clearTimeout(quiet);
      quiet = setTimeout(() => stop.abort(), quietMs);
      hash.update(part);
      const writer = sink;
      await saving(() => writer.write(part));
      receivedBytes += part.byteLength;
      onProgress?.({ receivedBytes, totalBytes });
    }
    const writer = sink;
    await saving(() => writer.end());
    return hash.digest("hex");
  } catch (error) {
    // end() can throw at once on a full disk, and that error would hide the real one.
    const writer = sink;
    if (writer !== null)
      await Promise.resolve()
        .then(() => writer.end())
        .catch(() => undefined);
    if (stop.signal.aborted)
      throw new Error(`The download stopped: no data came for ${String(Math.round(quietMs / 1000))} seconds.`, {
        cause: error,
      });
    if (error instanceof DownloadRefused || error instanceof SaveFailed) throw error;
    throw new Error(`The download failed (${messageOf(error)}).`, { cause: error });
  } finally {
    clearTimeout(quiet);
  }
}

/** The server answered, but with no model. */
class DownloadRefused extends Error {}

/** A file error names the path, which holds the home folder. Only its code leaves the core. */
class SaveFailed extends Error {}

async function saving<T>(work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "unknown error";
    throw new SaveFailed(`Eva could not save the model (${code}). Check the free space on this computer.`, {
      cause: error,
    });
  }
}

const renameTries = 5;
const renameRetryDelayMs = 500;

/**
 * Windows Defender can hold a new file for a moment to scan it. The download already passed its
 * checksum, so the rename tries again instead of throwing the whole model away.
 */
async function renameHeldFile(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= renameTries || (code !== "EBUSY" && code !== "EPERM")) throw error;
      await Bun.sleep(renameRetryDelayMs);
    }
  }
}

/** Never throws: on Windows a file can stay held for a moment, and that error would hide the real one. */
function removeQuietly(file: string): void {
  try {
    rmSync(file, { force: true });
  } catch {
    // The next download empties the file first.
  }
}

async function installStep(name: string, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    throw new EvaError(
      "engine_install_failed",
      `Eva could not install ${name}: ${messageOf(error)} ${voiceInstallSteps()}`,
      {
        cause: error,
      },
    );
  }
}

interface Release {
  readonly assets?: { name?: unknown; browser_download_url?: unknown; digest?: unknown }[];
}

async function readRelease(url: string): Promise<Release> {
  return (await (await download(url)).json()) as Release;
}

async function readReleases(url: string): Promise<readonly Release[]> {
  const list: unknown = await (await download(url)).json();
  return Array.isArray(list) ? (list as Release[]) : [];
}

/**
 * The newest release that holds the file. GitHub lists the newest first. whisper.cpp marks its
 * build releases as pre-releases at random, so the mark decides nothing. The checksum still checks
 * each file.
 */
function newestWithFile(releases: readonly Release[], file: string): Release {
  return releases.find((release) => release.assets?.some((asset) => asset.name === file) === true) ?? {};
}

function buildName(builds: Readonly<Record<string, string>>, name: string, inputs: VoiceInstallInputs): string {
  const build = builds[`${inputs.platform}-${inputs.arch}`];
  if (build === undefined) throw new Error(`${name} has no build for ${inputs.platform} on ${inputs.arch}.`);
  return build;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Where a build of a release is, and its checksum. */
interface CheckedAsset {
  readonly url: string;
  readonly sha256: string;
}

function releaseAsset(release: Release, archive: string, name: ProgramFolder): CheckedAsset {
  const asset = release.assets?.find((candidate) => candidate.name === archive);
  if (typeof asset?.browser_download_url !== "string") throw new Error(`The ${name} release lists no ${archive}.`);
  const expected = typeof asset.digest === "string" ? /^sha256:([0-9a-f]{64})$/i.exec(asset.digest)?.[1] : undefined;
  if (expected === undefined) throw new Error(`The ${name} release lists no checksum for ${archive}.`);
  return { url: asset.browser_download_url, sha256: expected };
}

/** Downloads the archive, checks it, and puts the folder that `holdsProgram` picks in place of Eva's copy. */
async function installArchive(
  asset: CheckedAsset,
  archive: string,
  name: ProgramFolder,
  inputs: VoiceInstallInputs,
  holdsProgram: (folder: string) => boolean,
): Promise<void> {
  const bytes = new Uint8Array(await (await download(asset.url)).arrayBuffer());
  if (sha256(bytes) !== asset.sha256.toLowerCase())
    throw new Error(`The ${name} download does not match its checksum, so Eva installed nothing.`);

  const path = pathOf(inputs);
  const folder = ownFolder(name, inputs.platform, inputs.homeFolder, inputs.environment);
  mkdirSync(path.dirname(folder), { recursive: true });
  // Its own staging folder: two installs at once never share a file.
  const staging = mkdtempSync(path.join(path.dirname(folder), `${name}-download-`));
  try {
    const archivePath = path.join(staging, archive);
    const extracted = path.join(staging, "extracted");
    writeFileSync(archivePath, bytes);
    mkdirSync(extracted);
    await run(
      inputs.platform === "win32"
        ? [windowsTar(inputs.environment), "-xf", archivePath, "-C", extracted]
        : ["tar", archive.endsWith(".tar.xz") ? "-xJf" : "-xzf", archivePath, "-C", extracted],
      inputs,
      commandTimeoutMs,
    );
    const top = findFolder(extracted, holdsProgram, path, 3);
    if (top === null) throw new Error(`The ${name} archive holds no program.`);
    replaceFolder(folder, top, path.join(staging, "old"));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** The first folder, at most `depth` levels down, that `holds` picks. Each release nests its files in its own way. */
function findFolder(
  folder: string,
  holds: (folder: string) => boolean,
  path: typeof posix,
  depth: number,
): string | null {
  if (holds(folder)) return folder;
  if (depth === 0) return null;
  for (const name of readdirSync(folder)) {
    const child = path.join(folder, name);
    if (!statSync(child).isDirectory()) continue;
    const found = findFolder(child, holds, path, depth - 1);
    if (found !== null) return found;
  }
  return null;
}

function pathOf(inputs: EngineInstallInputs): typeof posix {
  return inputs.platform === "win32" ? win32 : posix;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
