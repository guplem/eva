import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTranscriber, type VoiceTools } from "../../../../src/core/voice/transcriber.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import type { ProcessResult, ProcessRunOptions, ProcessRunner } from "../../../../src/shared/process-runner.ts";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-voice-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const tools: VoiceTools = {
  ffmpegExecutable: "ffmpeg",
  whisperExecutable: "whisper-cli",
  modelPath: "/models/ggml-base.bin",
  vadModelPath: null,
  language: null,
};

interface RecordedRun {
  readonly command: readonly string[];
  readonly inputBytes: number[] | null;
}

function fakeRunner(
  answer: (command: readonly string[], options: ProcessRunOptions) => ProcessResult | Promise<ProcessResult>,
): {
  runner: ProcessRunner;
  runs: RecordedRun[];
} {
  const runs: RecordedRun[] = [];
  return {
    runs,
    runner: {
      run: async (command, options) => {
        const input = command.includes("-i") ? command[command.indexOf("-i") + 1] : undefined;
        runs.push({ command, inputBytes: input === undefined ? null : [...readFileSync(input)] });
        return answer(command, options);
      },
    },
  };
}

const ok = (stdout = ""): ProcessResult => ({ exitCode: 0, stdout, stderr: "" });

/** What Windows answers while a stopped program still holds a file. */
const busy = (): Error => Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });

describe("createTranscriber (lessons 71, 123)", () => {
  test("decodes with ffmpeg, transcribes with whisper, and leaves no audio behind", async () => {
    const { runner, runs } = fakeRunner((command) => ok(command[0] === "whisper-cli" ? " Buy milk.\n" : ""));
    const transcribe = createTranscriber({ tools: () => tools, runner, environment: {}, temporaryRoot: folder });
    expect(await transcribe(new Uint8Array([7, 8]))).toBe("Buy milk.");
    expect(runs[0]?.inputBytes).toEqual([7, 8]);
    expect(runs[0]?.command.slice(0, 4)).toEqual(["ffmpeg", "-nostdin", "-loglevel", "error"]);
    expect(runs[1]?.command).toEqual([
      "whisper-cli",
      "--model",
      "/models/ggml-base.bin",
      "--file",
      expect.stringMatching(/note\.wav$/) as string,
      "--language",
      "auto",
      "--no-timestamps",
      "--no-prints",
      "--print-progress",
    ]);
    expect(readdirSync(folder)).toEqual([]);
  });

  test("each note reads the model in use, so a new choice needs no restart", async () => {
    const { runner, runs } = fakeRunner(() => ok());
    let modelPath = "/models/ggml-base.bin";
    const transcribe = createTranscriber({
      tools: () => ({ ...tools, modelPath }),
      runner,
      environment: {},
      temporaryRoot: folder,
    });
    await transcribe(new Uint8Array([1]));
    modelPath = "/models/ggml-small-q5_1.bin";
    await transcribe(new Uint8Array([1]));
    expect(runs[1]?.command[2]).toBe("/models/ggml-base.bin");
    expect(runs[3]?.command[2]).toBe("/models/ggml-small-q5_1.bin");
  });

  test("a long note gets more time, as a large model reads slower than speech", async () => {
    const timeouts: number[] = [];
    const runner: ProcessRunner = {
      run: (command, options) => {
        timeouts.push(options.timeoutMs);
        // One minute of 16 kHz mono 16-bit audio.
        if (command[0] === "ffmpeg") fs.writeFileSync(command.at(-1) ?? "", new Uint8Array(32_000 * 60));
        return Promise.resolve(ok());
      },
    };
    await createTranscriber({ tools: () => tools, runner, environment: {}, temporaryRoot: folder })(
      new Uint8Array([1]),
    );
    expect(timeouts[1]).toBe(180_000 + 10 * 60_000);
  });

  test("a very long note gets at most one more hour, so a stuck whisper does not hold every later note", async () => {
    const timeouts: number[] = [];
    const runner: ProcessRunner = {
      run: (command, options) => {
        timeouts.push(options.timeoutMs);
        // Ten minutes of audio.
        if (command[0] === "ffmpeg") fs.writeFileSync(command.at(-1) ?? "", new Uint8Array(32_000 * 600));
        return Promise.resolve(ok());
      },
    };
    await createTranscriber({ tools: () => tools, runner, environment: {}, temporaryRoot: folder })(
      new Uint8Array([1]),
    );
    expect(timeouts[1]).toBe(180_000 + 3_600_000);
  });

  test("a VAD model and a language reach whisper", async () => {
    const { runner, runs } = fakeRunner(() => ok());
    const transcribe = createTranscriber({
      tools: () => ({ ...tools, vadModelPath: "/models/vad.bin", language: "es" }),
      runner,
      environment: {},
      temporaryRoot: folder,
    });
    await transcribe(new Uint8Array([1]));
    expect(runs[1]?.command.slice(-4)).toEqual(["--print-progress", "--vad", "--vad-model", "/models/vad.bin"]);
    expect(runs[1]?.command).toContain("es");
  });

  test("whisper's marks for silence are not speech", async () => {
    const { runner } = fakeRunner((command) => ok(command[0] === "whisper-cli" ? "[BLANK_AUDIO]\n (silence) " : ""));
    const transcribe = createTranscriber({ tools: () => tools, runner, environment: {}, temporaryRoot: folder });
    expect(await transcribe(new Uint8Array([1]))).toBe("");
  });

  test("a failed decode or transcription throws, and still removes the audio", async () => {
    const decodeFails = fakeRunner(() => ({ exitCode: 1, stdout: "", stderr: "bad" }));
    const transcribe = createTranscriber({
      tools: () => tools,
      runner: decodeFails.runner,
      environment: {},
      temporaryRoot: folder,
    });
    let caught: unknown;
    try {
      await transcribe(new Uint8Array([1]));
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "process_failed")).toBe(true);
    const whisperFails = fakeRunner((command) =>
      command[0] === "whisper-cli" ? { exitCode: 2, stdout: "", stderr: "no model" } : ok(),
    );
    const second = createTranscriber({
      tools: () => tools,
      runner: whisperFails.runner,
      environment: {},
      temporaryRoot: folder,
    });
    const failure = await second(new Uint8Array([1])).then(
      () => null,
      (error: unknown) => error,
    );
    // The program's own last line says why.
    expect(String(failure)).toContain("whisper could not transcribe the voice note: no model");
    expect(readdirSync(folder)).toEqual([]);
  });

  test("a folder that Windows still holds keeps the real error, after five tries to delete it", async () => {
    const remove = spyOn(fs, "rmSync").mockImplementation(() => {
      throw busy();
    });
    try {
      const { runner } = fakeRunner((command) =>
        command[0] === "whisper-cli" ? { exitCode: 2, stdout: "", stderr: "timed out" } : ok(),
      );
      const transcribe = createTranscriber({ tools: () => tools, runner, environment: {}, temporaryRoot: folder });
      const failure = await transcribe(new Uint8Array([1])).then(
        () => null,
        (error: unknown) => error,
      );
      expect(String(failure)).toContain("whisper could not transcribe the voice note: timed out");
      expect(remove).toHaveBeenCalledTimes(5);
    } finally {
      remove.mockRestore();
    }
  });

  test("the delete tries again until a busy folder is free", async () => {
    const realRemove = fs.rmSync;
    let failures = 2;
    const remove = spyOn(fs, "rmSync").mockImplementation((path, options) => {
      if (failures > 0) {
        failures -= 1;
        throw busy();
      }
      realRemove(path, options);
    });
    try {
      const { runner } = fakeRunner(() => ok());
      await createTranscriber({ tools: () => tools, runner, environment: {}, temporaryRoot: folder })(
        new Uint8Array([1]),
      );
      expect(remove).toHaveBeenCalledTimes(3);
      expect(readdirSync(folder)).toEqual([]);
    } finally {
      remove.mockRestore();
    }
  });

  test("a note removes the audio that an earlier note could not delete, and nothing else", async () => {
    fs.mkdirSync(join(folder, "voice-old"));
    fs.writeFileSync(join(folder, "voice-old", "note.ogg"), "audio");
    fs.writeFileSync(join(folder, "sessions.json"), "{}");
    const { runner } = fakeRunner(() => ok());
    await createTranscriber({ tools: () => tools, runner, environment: {}, temporaryRoot: folder })(
      new Uint8Array([1]),
    );
    expect(readdirSync(folder)).toEqual(["sessions.json"]);
  });

  test("a whisper-cli that lacks a system library says which one, and how to add it", async () => {
    const { runner } = fakeRunner((command) =>
      command[0] === "whisper-cli"
        ? {
            exitCode: 127,
            stdout: "",
            stderr:
              "whisper-cli: error while loading shared libraries: libgomp.so.1: cannot open shared object file: No such file or directory\n",
          }
        : ok(),
    );
    const transcribe = createTranscriber({ tools: () => tools, runner, environment: {}, temporaryRoot: folder });
    const failure = await transcribe(new Uint8Array([1])).then(
      () => null,
      (error: unknown) => error,
    );
    expect(isEvaError(failure, "process_failed")).toBe(true);
    expect(String(failure)).toContain("whisper-cli cannot start: this computer lacks the library libgomp.so.1.");
    expect(String(failure)).toContain("sudo apt-get update && sudo apt-get install libgomp1");
  });

  describe("progress (#1303)", () => {
    /** ffmpeg writes `seconds` of audio, and whisper tells 40% and takes `whisperMs`. */
    function progressRunner(seconds: number, clock: { ms: number }, whisperMs = 0): ProcessRunner {
      return fakeRunner((command, options) => {
        if (command[0] === "ffmpeg") fs.writeFileSync(command.at(-1) ?? "", new Uint8Array(32_000 * seconds));
        else {
          options.onErrorLine?.("whisper_init_from_file: loading model");
          options.onErrorLine?.("whisper_print_progress_callback: progress =  40%");
          clock.ms += whisperMs;
        }
        return ok("text");
      }).runner;
    }

    test("tells when the note starts, its length and whisper's progress", async () => {
      const clock = { ms: 5_000 };
      const facts: unknown[] = [];
      const transcribe = createTranscriber({
        tools: () => tools,
        runner: progressRunner(10, clock),
        environment: {},
        temporaryRoot: folder,
        now: () => clock.ms,
      });
      await transcribe(new Uint8Array([1]), (fact) => facts.push(fact));
      expect(facts).toEqual([
        { startedAtMs: 5_000, msPerAudioSecond: null },
        { audioSeconds: 10 },
        { whisperShare: 0.4 },
      ]);
    });

    test("learns the speed of this computer for each model, and uses it for the next note", async () => {
      const clock = { ms: 0 };
      let modelPath = "/models/ggml-base.bin";
      const transcribe = createTranscriber({
        tools: () => ({ ...tools, modelPath }),
        runner: progressRunner(10, clock, 20_000),
        environment: {},
        temporaryRoot: folder,
        now: () => clock.ms,
      });
      await transcribe(new Uint8Array([1]));
      const second: unknown[] = [];
      await transcribe(new Uint8Array([1]), (fact) => second.push(fact));
      expect(second[0]).toEqual({ startedAtMs: 20_000, msPerAudioSecond: 2_000 });
      modelPath = "/models/ggml-small-q5_1.bin";
      const third: unknown[] = [];
      await transcribe(new Uint8Array([1]), (fact) => third.push(fact));
      expect(third[0]).toEqual({ startedAtMs: 40_000, msPerAudioSecond: null });
    });

    test("learns nothing from a failed note", async () => {
      const clock = { ms: 0 };
      const runner = fakeRunner((command) => {
        if (command[0] === "ffmpeg") fs.writeFileSync(command.at(-1) ?? "", new Uint8Array(32_000 * 10));
        clock.ms += 1_000;
        return command[0] === "whisper-cli" ? { exitCode: 2, stdout: "", stderr: "no model" } : ok();
      }).runner;
      const transcribe = createTranscriber({ tools: () => tools, runner, environment: {}, temporaryRoot: folder });
      await transcribe(new Uint8Array([1])).catch(() => undefined);
      const facts: unknown[] = [];
      await transcribe(new Uint8Array([1]), (fact) => facts.push(fact)).catch(() => undefined);
      expect(facts[0]).toMatchObject({ msPerAudioSecond: null });
    });

    test("a progress line does not hide why whisper failed", async () => {
      const { runner } = fakeRunner((command) =>
        command[0] === "whisper-cli"
          ? { exitCode: 2, stdout: "", stderr: "no model\nwhisper_print_progress_callback: progress =  5%\n" }
          : ok(),
      );
      const transcribe = createTranscriber({ tools: () => tools, runner, environment: {}, temporaryRoot: folder });
      const failure = await transcribe(new Uint8Array([1])).then(
        () => null,
        (error: unknown) => error,
      );
      expect(String(failure)).toContain("whisper could not transcribe the voice note: no model");
    });

    test("a bad speed file means no speed yet", async () => {
      fs.writeFileSync(join(folder, "transcribe-speed.json"), "not json");
      const clock = { ms: 0 };
      const facts: unknown[] = [];
      await createTranscriber({
        tools: () => tools,
        runner: progressRunner(10, clock),
        environment: {},
        temporaryRoot: folder,
        now: () => clock.ms,
      })(new Uint8Array([1]), (fact) => facts.push(fact));
      expect(facts[0]).toEqual({ startedAtMs: 0, msPerAudioSecond: null });
    });
  });

  test("one note at a time, and a failed note does not block the next", async () => {
    let running = 0;
    let most = 0;
    let calls = 0;
    const { runner } = fakeRunner(async (command) => {
      running += 1;
      most = Math.max(most, running);
      await Bun.sleep(5);
      running -= 1;
      calls += 1;
      if (calls === 1) return { exitCode: 1, stdout: "", stderr: "" };
      return ok(command[0] === "whisper-cli" ? "two" : "");
    });
    const transcribe = createTranscriber({ tools: () => tools, runner, environment: {}, temporaryRoot: folder });
    const results = await Promise.allSettled([transcribe(new Uint8Array([1])), transcribe(new Uint8Array([2]))]);
    expect(results.map((result) => result.status)).toEqual(["rejected", "fulfilled"]);
    expect(most).toBe(1);
    expect(existsSync(folder) && statSync(folder).isDirectory()).toBe(true);
  });
});
