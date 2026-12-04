import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelDownloadProgress } from "../../../../src/core/engine-install/voice-install.ts";
import { VoiceModelChooser, type VoiceModelChooserOptions } from "../../../../src/core/voice/voice-model-chooser.ts";
import type { VoiceModel } from "../../../../src/core/voice/voice-models.ts";

let home: string;
let folder: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-voice-models-"));
  folder = join(home, "voice");
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

interface Harness {
  readonly chooser: VoiceModelChooser;
  readonly saved: (string | null)[];
  /** Ends the running download: with no argument it writes the file, with a message it fails. */
  finish: (failure?: string) => void;
  progress: (received: number, total: number) => void;
  lockTaken: boolean;
}

function harness(overrides: Partial<VoiceModelChooserOptions> = {}, inUse: string | null = null): Harness {
  const saved: (string | null)[] = [];
  let modelPath = inUse;
  const state: Harness = {
    chooser: undefined as unknown as VoiceModelChooser,
    saved,
    finish: () => undefined,
    progress: () => undefined,
    lockTaken: false,
  };
  const options: VoiceModelChooserOptions = {
    homeRoot: home,
    modelPath: () => modelPath,
    saveModelPath: (path) => {
      saved.push(path);
      modelPath = path;
    },
    download: (model: VoiceModel, path: string, onProgress: (progress: ModelDownloadProgress) => void) =>
      new Promise<void>((resolve, reject) => {
        state.progress = (receivedBytes, totalBytes) => onProgress({ receivedBytes, totalBytes });
        state.finish = (failure) => {
          if (failure !== undefined) {
            reject(new Error(failure));
            return;
          }
          mkdirSync(folder, { recursive: true });
          writeFileSync(path, model.id);
          resolve();
        };
      }),
    lock: {
      take: () => {
        if (state.lockTaken) return false;
        state.lockTaken = true;
        return true;
      },
      release: () => {
        state.lockTaken = false;
      },
    },
    redact: (text) => text,
    missingPrograms: () => [],
    ...overrides,
  };
  return Object.assign(state, { chooser: new VoiceModelChooser(options) });
}

function onDisk(file: string): string {
  mkdirSync(folder, { recursive: true });
  const path = join(folder, file);
  writeFileSync(path, "a pretend model");
  return path;
}

describe("VoiceModelChooser", () => {
  test("the list names each model with its size and hint, and marks the one in use", () => {
    const base = onDisk("ggml-base.bin");
    const { chooser } = harness({}, base);
    const state = chooser.list();
    expect(state.models.map((model) => model.id)).toEqual(["base", "small", "large-v3-turbo"]);
    expect(state.models[0]).toMatchObject({ id: "base", onDisk: true, inUse: true, sizeBytes: 147_951_465 });
    expect(state.models[1]).toMatchObject({ id: "small", onDisk: false, inUse: false });
    expect(state.models[1]?.hint).toContain("slower");
    expect(state).toMatchObject({ custom: null, download: null, problem: null, missingPrograms: [] });
  });

  test("a model that the settings name outside the list shows by its file name only", () => {
    const { chooser } = harness({}, join(home, "elsewhere", "my-model.bin"));
    const state = chooser.list();
    expect(state.custom).toBe("my-model.bin");
    expect(state.models.some((model) => model.inUse)).toBe(false);
  });

  test("a model on disk is chosen at once", () => {
    onDisk("ggml-small-q5_1.bin");
    const run = harness();
    expect(run.chooser.choose("small")).toEqual({ ok: true, message: "Voice notes now use the small model." });
    expect(run.saved).toEqual([join(folder, "ggml-small-q5_1.bin")]);
    expect(run.chooser.list().models[1]?.inUse).toBe(true);
  });

  test("a missing model downloads with its share, then voice notes use it", async () => {
    const run = harness();
    const answer = run.chooser.choose("large-v3-turbo");
    expect(answer.ok).toBe(true);
    expect(answer.message).toContain("574 MB");
    expect(answer.started).toBe(true);
    expect(run.lockTaken).toBe(true);
    // The download starts at the next tick.
    await Bun.sleep(0);
    run.progress(100, 400);
    expect(run.chooser.list().download).toEqual({ id: "large-v3-turbo", receivedBytes: 100, totalBytes: 400 });
    // A second press waits for the first.
    expect(run.chooser.choose("small").ok).toBe(false);
    run.finish();
    await run.chooser.idle();
    expect(run.saved).toEqual([join(folder, "ggml-large-v3-turbo-q5_0.bin")]);
    expect(run.chooser.list().download).toBeNull();
    expect(run.lockTaken).toBe(false);
  });

  test("a failed download keeps the setting and names the problem until the next try", async () => {
    const run = harness();
    run.chooser.choose("small");
    await Bun.sleep(0);
    run.finish("The download failed (503).");
    await run.chooser.idle();
    expect(run.saved).toEqual([]);
    expect(run.chooser.list().problem).toBe("The download failed (503).");
    expect(run.lockTaken).toBe(false);
    run.chooser.choose("small");
    expect(run.chooser.list().problem).toBeNull();
  });

  test("a choice of a model on disk also clears the last problem", async () => {
    onDisk("ggml-base.bin");
    const run = harness();
    run.chooser.choose("small");
    await Bun.sleep(0);
    run.finish("The download failed (503).");
    await run.chooser.idle();
    expect(run.chooser.choose("base").ok).toBe(true);
    expect(run.chooser.list().problem).toBeNull();
  });

  test("a choice names the programs that voice notes still need", () => {
    onDisk("ggml-small-q5_1.bin");
    const run = harness({ missingPrograms: () => ["ffmpeg"] });
    expect(run.chooser.list().missingPrograms).toEqual(["ffmpeg"]);
    expect(run.chooser.choose("small")).toEqual({
      ok: true,
      message:
        "Voice notes will use the small model. They also need ffmpeg: press Install in the voice notes row of Versions.",
    });
  });

  test("a download that throws at once still frees the lock and names the problem", async () => {
    const run = harness({
      download: () => {
        throw new Error("no inputs");
      },
    });
    expect(run.chooser.choose("small").ok).toBe(true);
    await run.chooser.idle();
    expect(run.lockTaken).toBe(false);
    expect(run.chooser.list()).toMatchObject({ download: null, problem: "no inputs" });
  });

  test("a download waits while Eva installs another tool", () => {
    const run = harness();
    run.lockTaken = true;
    expect(run.chooser.choose("small")).toEqual({
      ok: false,
      message: "Eva is installing another tool. Try again when it is done.",
    });
  });

  test("an unknown model is refused", () => {
    const run = harness();
    expect(run.chooser.choose("huge").ok).toBe(false);
    expect(run.chooser.remove("huge").ok).toBe(false);
  });

  test("a model that is not in use can be deleted, and the one in use cannot", () => {
    const base = onDisk("ggml-base.bin");
    const small = onDisk("ggml-small-q5_1.bin");
    const run = harness({}, base);
    expect(run.chooser.remove("base")).toEqual({
      ok: false,
      message: "Voice notes use this model. Choose another one first.",
    });
    expect(existsSync(base)).toBe(true);
    expect(run.chooser.remove("small")).toEqual({ ok: true, message: "Deleted the small model." });
    expect(existsSync(small)).toBe(false);
  });

  test("a model that downloads now cannot be deleted", () => {
    const run = harness();
    run.chooser.choose("small");
    expect(run.chooser.remove("small").ok).toBe(false);
  });

  test("a file that the system still holds asks to try again", () => {
    onDisk("ggml-small-q5_1.bin");
    const run = harness({
      removeFile: () => {
        throw Object.assign(new Error("busy"), { code: "EBUSY" });
      },
    });
    expect(run.chooser.remove("small")).toEqual({
      ok: false,
      message: "The system still uses the file. Try again in a moment.",
    });
  });
});
