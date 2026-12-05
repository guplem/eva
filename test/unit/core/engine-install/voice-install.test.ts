import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  installFfmpeg,
  installPiper,
  installSpeechVoice,
  installVoiceModel,
  installWhisper,
  locateVoiceProgram,
  ownVoicePrograms,
  piperHasBuild,
  voiceInstallSteps,
  type VoiceInstallInputs,
} from "../../../../src/core/engine-install/voice-install.ts";
import { defaultVoiceModel, findVoiceModel, type VoiceModel } from "../../../../src/core/voice/voice-models.ts";
import { findSpeechVoice, speechVoiceFiles, speechVoiceFolder } from "../../../../src/core/voice/speech-voices.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import type { ProcessRunner } from "../../../../src/shared/process-runner.ts";

const archive = new TextEncoder().encode("a pretend archive");
const archiveHash = createHash("sha256").update(archive).digest("hex");
const model = new TextEncoder().encode("a pretend whisper model");
const modelHash = createHash("sha256").update(model).digest("hex");

async function caught(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    return error;
  }
  return null;
}

describe("ownVoicePrograms", () => {
  test("puts each program in the user's own folders, beside Eva's gh", () => {
    expect(ownVoicePrograms("linux", "/srv/example", {})).toEqual({
      ffmpeg: "/srv/example/.local/lib/ffmpeg/bin/ffmpeg",
      whisper: "/srv/example/.local/lib/whisper.cpp/whisper-cli",
      piper: "/srv/example/.local/lib/piper/piper",
    });
    expect(ownVoicePrograms("win32", "D:\\Homes\\example", { LOCALAPPDATA: "D:\\Local" })).toEqual({
      ffmpeg: "D:\\Local\\Programs\\ffmpeg\\bin\\ffmpeg.exe",
      whisper: "D:\\Local\\Programs\\whisper.cpp\\whisper-cli.exe",
      piper: "D:\\Local\\Programs\\piper\\piper.exe",
    });
  });
});

describe("locateVoiceProgram", () => {
  const own = "/srv/example/.local/lib/ffmpeg/bin/ffmpeg";

  test("a path from the settings wins, then the name on the PATH, then Eva's own copy", () => {
    const nothing = { which: () => null, exists: () => false };
    expect(locateVoiceProgram("/opt/ffmpeg", own, nothing)).toBe("/opt/ffmpeg");
    expect(locateVoiceProgram("ffmpeg", own, { which: () => "/usr/bin/ffmpeg", exists: () => true })).toBe("ffmpeg");
    expect(locateVoiceProgram("ffmpeg", own, { which: () => null, exists: (path) => path === own })).toBe(own);
    // With nothing found, the name stays, so the error names the program.
    expect(locateVoiceProgram("ffmpeg", own, nothing)).toBe("ffmpeg");
  });
});

describe("the voice installs", () => {
  let home: string;
  let server: ReturnType<typeof Bun.serve> | null;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "eva-voice-install-"));
    server = null;
  });
  afterEach(() => {
    void server?.stop(true);
    rmSync(home, { recursive: true, force: true });
  });

  /** Each release as GitHub's API describes it, and the model, on one fake server. */
  function serve(digest: string | null = `sha256:${archiveHash}`): string {
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const base = `http://127.0.0.1:${String(server?.port)}`;
        const path = new URL(request.url).pathname;
        const release = (names: string[]): Response =>
          Response.json({
            assets: names.map((name) => ({
              name,
              browser_download_url: `${base}/files/${name}`,
              ...(digest === null ? {} : { digest }),
            })),
          });
        if (path === "/ffmpeg")
          return release(["ffmpeg-master-latest-linux64-gpl.tar.xz", "ffmpeg-master-latest-win64-gpl.zip"]);
        // As GitHub lists whisper.cpp today: the newest version holds no files, and a build release
        // marked as a pre-release holds them.
        if (path === "/whisper")
          return Response.json([
            { tag_name: "v1.9.5", prerelease: false, assets: [] },
            {
              tag_name: "b5454",
              prerelease: true,
              assets: ["whisper-bin-ubuntu-x64.tar.gz", "whisper-bin-x64.zip"].map((name) => ({
                name,
                browser_download_url: `${base}/files/${name}`,
                ...(digest === null ? {} : { digest }),
              })),
            },
          ]);
        // Two releases that hold the files: the newer one comes first, as GitHub lists them.
        if (path === "/whisper-two")
          return Response.json([
            {
              tag_name: "b5454",
              prerelease: true,
              assets: [
                {
                  name: "whisper-bin-ubuntu-x64.tar.gz",
                  browser_download_url: `${base}/files/whisper-bin-ubuntu-x64.tar.gz`,
                  digest,
                },
              ],
            },
            {
              tag_name: "b4938",
              prerelease: false,
              assets: [{ name: "whisper-bin-ubuntu-x64.tar.gz", browser_download_url: `${base}/old`, digest }],
            },
          ]);
        // A body that sends one part, then nothing, as a line that stalls.
        if (path === "/models/stall")
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(model.slice(0, 4));
              },
            }),
          );
        if (path.startsWith("/models/")) return new Response(model);
        if (path.startsWith("/files/")) return new Response(archive);
        return new Response("not found", { status: 404 });
      },
    });
    return `http://127.0.0.1:${String(server.port)}`;
  }

  /** `tar` writes each file where the release keeps it. Each other program starts well. */
  function tarRunner(commands: string[][], files: readonly string[]): ProcessRunner {
    return {
      run: (command) => {
        commands.push([...command]);
        if (!command.includes("-C")) return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
        const target = command[command.indexOf("-C") + 1] ?? "";
        for (const file of files) {
          mkdirSync(join(target, file, ".."), { recursive: true });
          writeFileSync(join(target, file), `pretend ${file}`);
        }
        return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
      },
    };
  }

  function inputs(runner: ProcessRunner, base: string): VoiceInstallInputs {
    return {
      runner,
      environment: {},
      platform: "linux",
      arch: "x64",
      homeFolder: home,
      ffmpegReleaseUrl: `${base}/ffmpeg`,
      whisperReleaseUrl: `${base}/whisper`,
      voiceModelSource: `${base}/models`,
      voiceModelSha256: modelHash,
      piperReleaseUrl: `${base}/files`,
      piperSha256: archiveHash,
      speechVoiceSource: `${base}/models`,
      speechVoiceSha256: modelHash,
    };
  }

  test("ffmpeg comes from its release build, checked, in ~/.local/lib/ffmpeg with a link", async () => {
    const commands: string[][] = [];
    const runner = tarRunner(commands, ["ffmpeg-master-latest-linux64-gpl/bin/ffmpeg"]);
    const program = await installFfmpeg(inputs(runner, serve()));
    // The install builds a Linux path, also when the tests run on Windows.
    expect(program).toBe(`${home}/.local/lib/ffmpeg/bin/ffmpeg`);
    expect(readFileSync(program, "utf8")).toBe("pretend ffmpeg-master-latest-linux64-gpl/bin/ffmpeg");
    expect(commands[0]?.slice(0, 2)).toEqual(["tar", "-xJf"]);
    if (process.platform !== "win32")
      expect(lstatSync(join(home, ".local", "bin", "ffmpeg")).isSymbolicLink()).toBe(true);
    // The staging folder is gone.
    expect(readdirSync(join(home, ".local", "lib"))).toEqual(["ffmpeg"]);
  });

  test("whisper-cli moves with the libraries beside it", async () => {
    const commands: string[][] = [];
    const runner = tarRunner(commands, ["whisper-bin-ubuntu-x64/whisper-cli", "whisper-bin-ubuntu-x64/libwhisper.so"]);
    const program = await installWhisper(inputs(runner, serve()));
    expect(program).toBe(`${home}/.local/lib/whisper.cpp/whisper-cli`);
    expect(existsSync(join(home, ".local", "lib", "whisper.cpp", "libwhisper.so"))).toBe(true);
    expect(commands[0]?.slice(0, 2)).toEqual(["tar", "-xzf"]);
    if (process.platform !== "win32")
      expect(lstatSync(join(home, ".local", "bin", "whisper-cli")).isSymbolicLink()).toBe(true);
  });

  test("whisper-cli comes from the newest release that holds the build, whatever its pre-release mark", async () => {
    const runner = tarRunner([], ["whisper-bin-ubuntu-x64/whisper-cli"]);
    const base = serve();
    // Today's list: the newest version holds no files, and a pre-release holds them.
    await installWhisper(inputs(runner, base));
    // The newer of two releases wins: the older one's /old would fail the download.
    const program = await installWhisper({ ...inputs(runner, base), whisperReleaseUrl: `${base}/whisper-two` });
    expect(readFileSync(program, "utf8")).toBe("pretend whisper-bin-ubuntu-x64/whisper-cli");
  });

  test("a whisper-cli that lacks a system library fails the install, with the command that adds it", async () => {
    const commands: string[][] = [];
    const tar = tarRunner(commands, ["whisper-bin-ubuntu-x64/whisper-cli"]);
    const runner: ProcessRunner = {
      run: (command, options) =>
        command[0] === "tar"
          ? tar.run(command, options)
          : Promise.resolve({
              exitCode: 127,
              stdout: "",
              stderr: `${command[0] ?? ""}: error while loading shared libraries: libgomp.so.1: cannot open shared object file: No such file or directory\n`,
            }),
    };
    const failure = String(await caught(installWhisper(inputs(runner, serve()))));
    expect(failure).toContain("whisper-cli cannot start: this computer lacks the library libgomp.so.1.");
    expect(failure).toContain("sudo apt-get update && sudo apt-get install libgomp1");
  });

  test("piper comes from its pinned build with its voice data, checked, in ~/.local/lib/piper", async () => {
    const commands: string[][] = [];
    const runner = tarRunner(commands, ["piper/piper", "piper/libpiper_phonemize.so", "piper/espeak-ng-data/es_dict"]);
    const program = await installPiper(inputs(runner, serve()));
    expect(program).toBe(`${home}/.local/lib/piper/piper`);
    expect(existsSync(join(home, ".local", "lib", "piper", "espeak-ng-data", "es_dict"))).toBe(true);
    expect(commands[0]?.slice(0, 2)).toEqual(["tar", "-xzf"]);
    // It starts once, so a missing library shows now.
    expect(commands.at(-1)).toEqual([program, "--help"]);
  });

  test("a piper download that does not match its pinned checksum, or a system with no build, installs nothing", async () => {
    const base = serve();
    const runner = tarRunner([], ["piper/piper"]);
    const wrong = await caught(installPiper({ ...inputs(runner, base), piperSha256: "0".repeat(64) }));
    expect(String(wrong)).toContain("Eva could not install Piper");
    expect(existsSync(join(home, ".local", "lib", "piper"))).toBe(false);
    const none = await caught(installPiper({ ...inputs(runner, base), platform: "win32", arch: "arm64" }));
    expect(String(none)).toContain("Piper has no build for win32 on arm64");
  });

  test("a voice downloads its model and its settings to the speech folder, with one share for both", async () => {
    const base = serve();
    const voice = findSpeechVoice("es_ES-davefx-medium");
    if (voice === null) throw new Error("The list has no Spanish voice.");
    const shares: number[] = [];
    await installSpeechVoice(join(home, "eva-ana"), voice, inputs(tarRunner([], []), base), (progress) =>
      shares.push(progress.receivedBytes / progress.totalBytes),
    );
    const files = speechVoiceFiles(join(home, "eva-ana"), voice);
    expect(readFileSync(files.model, "utf8")).toBe("a pretend whisper model");
    expect(readFileSync(files.config, "utf8")).toBe("a pretend whisper model");
    expect(shares.at(-1)).toBe(1);
    expect(shares.every((share, index) => index === 0 || share >= (shares[index - 1] ?? 0))).toBe(true);
  });

  test("a voice that does not match its checksum saves neither file", async () => {
    const base = serve();
    const voice = findSpeechVoice("es_ES-davefx-medium");
    if (voice === null) throw new Error("The list has no Spanish voice.");
    const wrong = await caught(
      installSpeechVoice(join(home, "eva-ana"), voice, {
        ...inputs(tarRunner([], []), base),
        speechVoiceSha256: "0".repeat(64),
      }),
    );
    expect(String(wrong)).toContain("Eva could not install the voice");
    expect(readdirSync(speechVoiceFolder(join(home, "eva-ana")))).toEqual([]);
  });

  test("a good settings file with a bad model saves neither file, and leaves no partial download", async () => {
    const good = "the voice settings";
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) => new Response(new URL(request.url).pathname.endsWith(".json") ? good : "a broken model"),
    });
    const voice = findSpeechVoice("es_ES-davefx-medium");
    if (voice === null) throw new Error("The list has no Spanish voice.");
    const wrong = await caught(
      installSpeechVoice(join(home, "eva-ana"), voice, {
        ...inputs(tarRunner([], []), `http://127.0.0.1:${String(server.port)}`),
        speechVoiceSource: `http://127.0.0.1:${String(server.port)}`,
        speechVoiceSha256: createHash("sha256").update(good).digest("hex"),
      }),
    );
    expect(String(wrong)).toContain("Eva could not install the voice");
    expect(readdirSync(speechVoiceFolder(join(home, "eva-ana")))).toEqual([]);
  });

  test("names the computers that have a Piper build", () => {
    expect(piperHasBuild("linux", "x64")).toBe(true);
    expect(piperHasBuild("win32", "x64")).toBe(true);
    expect(piperHasBuild("darwin", "arm64")).toBe(false);
    expect(piperHasBuild("win32", "arm64")).toBe(false);
  });

  test("a new install replaces an old copy", async () => {
    const base = serve();
    await installWhisper(inputs(tarRunner([], ["whisper-bin-ubuntu-x64/whisper-cli", "old.so"]), base));
    await installWhisper(inputs(tarRunner([], ["whisper-bin-ubuntu-x64/whisper-cli"]), base));
    expect(readdirSync(join(home, ".local", "lib", "whisper.cpp"))).toEqual(["whisper-cli"]);
  });

  test("a download that does not match its checksum, or that has none, installs nothing", async () => {
    const runner = tarRunner([], ["ffmpeg-master-latest-linux64-gpl/bin/ffmpeg"]);
    const wrong = await caught(installFfmpeg(inputs(runner, serve(`sha256:${"0".repeat(64)}`))));
    expect(isEvaError(wrong, "engine_install_failed")).toBe(true);
    expect(String(wrong)).toContain("does not match its checksum");
    expect(String(wrong)).toContain(voiceInstallSteps());
    void server?.stop(true);
    expect(String(await caught(installFfmpeg(inputs(runner, serve(null)))))).toContain("lists no checksum");
    expect(existsSync(join(home, ".local", "lib", "ffmpeg"))).toBe(false);
  });

  test("an archive without the program, a system with no build, or a failed download gives the steps", async () => {
    const base = serve();
    expect(String(await caught(installWhisper(inputs(tarRunner([], ["README.md"]), base))))).toContain(
      "holds no program",
    );
    const arm = await caught(installWhisper({ ...inputs(tarRunner([], []), base), platform: "darwin", arch: "arm64" }));
    expect(String(arm)).toContain("no build for darwin on arm64");
    const offline = await caught(
      installFfmpeg({ ...inputs(tarRunner([], []), base), ffmpegReleaseUrl: `${base}/gone` }),
    );
    expect(String(offline)).toContain("The download failed (404)");
    expect(String(offline)).toContain("reference.md#optional-features");
  });

  test("the model lands at its path whole, and a wrong download saves nothing", async () => {
    const base = serve();
    const modelPath = join(home, "eva-ana", "voice", "ggml-base.bin");
    await installVoiceModel(modelPath, inputs(tarRunner([], []), base));
    expect(readFileSync(modelPath, "utf8")).toBe("a pretend whisper model");
    rmSync(modelPath);
    const wrong = await caught(
      installVoiceModel(modelPath, { ...inputs(tarRunner([], []), base), voiceModelSha256: "0".repeat(64) }),
    );
    expect(String(wrong)).toContain("Eva could not install the speech model");
    expect(readdirSync(join(home, "eva-ana", "voice"))).toEqual([]);
  });

  test("a chosen model downloads in parts, with its share, to its own file", async () => {
    const base = serve();
    const small = findVoiceModel("small");
    if (small === null) throw new Error("The list has no small model.");
    const modelPath = join(home, "voice", small.file);
    const shares: string[] = [];
    await installVoiceModel(modelPath, inputs(tarRunner([], []), base), {
      model: small,
      onProgress: (progress) => shares.push(`${String(progress.receivedBytes)}/${String(progress.totalBytes)}`),
    });
    expect(readFileSync(modelPath, "utf8")).toBe("a pretend whisper model");
    expect(shares.at(-1)).toBe(`${String(model.byteLength)}/${String(model.byteLength)}`);
  });

  test("a longer file left by a stopped download does not keep its tail", async () => {
    const base = serve();
    const modelPath = join(home, "voice", "ggml-base.bin");
    mkdirSync(join(home, "voice"), { recursive: true });
    writeFileSync(`${modelPath}.download`, "x".repeat(model.byteLength * 3));
    await installVoiceModel(modelPath, inputs(tarRunner([], []), base));
    expect(readFileSync(modelPath, "utf8")).toBe("a pretend whisper model");
  });

  test("a file that cannot be saved names its error code, never the path with the home folder", async () => {
    const base = serve();
    const modelPath = join(home, "voice", "ggml-base.bin");
    // A folder where the download file goes: the save fails as a full disk would.
    mkdirSync(join(`${modelPath}.download`, "inside"), { recursive: true });
    const error = await caught(installVoiceModel(modelPath, inputs(tarRunner([], []), base)));
    expect(String(error)).toContain("Eva could not save the model (");
    expect(String(error)).not.toContain(home);
  });

  test("a model that cannot take its place names its error code, never the path with the home folder", async () => {
    const base = serve();
    // A folder with a file in it, where the model goes: the rename fails.
    const modelPath = join(home, "voice", "ggml-base.bin");
    mkdirSync(modelPath, { recursive: true });
    writeFileSync(join(modelPath, "kept"), "kept");
    const error = await caught(installVoiceModel(modelPath, inputs(tarRunner([], []), base)));
    expect(String(error)).toContain("Eva could not save the model (");
    expect(String(error)).not.toContain(home);
  });

  test("a download that stops sending fails after the quiet time and leaves no file", async () => {
    const base = serve();
    const stalled: VoiceModel = { ...defaultVoiceModel, file: "stall" };
    const modelPath = join(home, "voice", "stall");
    const error = await caught(
      installVoiceModel(modelPath, { ...inputs(tarRunner([], []), base), voiceModelQuietMs: 200 }, { model: stalled }),
    );
    expect(String(error)).toContain("no data came for");
    expect(readdirSync(join(home, "voice"))).toEqual([]);
  });
});
