import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSpeaker, maxSpokenCharacters, type SpeakerOptions } from "../../../../src/core/voice/speaker.ts";
import { findSpeechVoice, speechVoiceFiles, type SpeechVoice } from "../../../../src/core/voice/speech-voices.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import type { ProcessRunOptions, ProcessRunner } from "../../../../src/shared/process-runner.ts";

interface Run {
  readonly command: readonly string[];
  readonly options: ProcessRunOptions;
}

let home: string;
let voice: SpeechVoice;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-speaker-"));
  const found = findSpeechVoice("es_ES-davefx-medium");
  if (found === null) throw new Error("The list has no Spanish voice.");
  voice = found;
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function installVoice(): void {
  const files = speechVoiceFiles(home, voice);
  mkdirSync(join(files.model, ".."), { recursive: true });
  writeFileSync(files.model, "model");
  writeFileSync(files.config, "config");
}

/** Piper writes the audio to the file that `--output_file` names. */
function piperRunner(runs: Run[], exitCode = 0, stderr = ""): ProcessRunner {
  return {
    run: (command, options) => {
      runs.push({ command, options });
      const output = command[command.indexOf("--output_file") + 1];
      if (exitCode === 0 && output !== undefined) writeFileSync(output, `RIFF ${options.stdin ?? ""}`);
      return Promise.resolve({ exitCode, stdout: "", stderr });
    },
  };
}

function options(runner: ProcessRunner, piper: string | null = "/opt/piper/piper"): SpeakerOptions {
  return {
    piper: () => piper,
    homeRoot: home,
    runner,
    environment: { PATH: "/usr/bin" },
    temporaryRoot: join(home, "state"),
  };
}

async function caught(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    return error;
  }
  return null;
}

describe("createSpeaker", () => {
  test("gives the audio that Piper writes for the text, with the voice's model, and deletes its folder", async () => {
    installVoice();
    const runs: Run[] = [];
    const speak = createSpeaker(options(piperRunner(runs)));
    const audio = await speak("Hola, buenos días.", voice);
    expect(new TextDecoder().decode(audio)).toBe("RIFF Hola, buenos días.");
    expect(runs[0]?.command.slice(0, 3)).toEqual(["/opt/piper/piper", "--model", speechVoiceFiles(home, voice).model]);
    expect(runs[0]?.options.stdin).toBe("Hola, buenos días.");
    expect(runs[0]?.options.timeoutMs).toBeGreaterThan(0);
    // The audio of a part never stays on the disk (lesson 123).
    expect(readdirSync(join(home, "state"))).toEqual([]);
  });

  test("speaks one part at a time, in order", async () => {
    installVoice();
    const order: string[] = [];
    let running = 0;
    const runner: ProcessRunner = {
      run: async (command, runOptions) => {
        running += 1;
        expect(running).toBe(1);
        await Bun.sleep(5);
        order.push(runOptions.stdin ?? "");
        writeFileSync(command[command.indexOf("--output_file") + 1] ?? "", "RIFF");
        running -= 1;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };
    const speak = createSpeaker(options(runner));
    await Promise.all([speak("Uno.", voice), speak("Dos.", voice), speak("Tres.", voice)]);
    expect(order).toEqual(["Uno.", "Dos.", "Tres."]);
  });

  test("skips a part that the page no longer wants before its turn", async () => {
    installVoice();
    const runs: Run[] = [];
    const speak = createSpeaker(options(piperRunner(runs)));
    const stop = new AbortController();
    const first = speak("Uno.", voice);
    const dropped = speak("Dos.", voice, stop.signal);
    stop.abort();
    await first;
    // An EvaError, so the API answers the gone page with no bug in its log.
    expect(isEvaError(await caught(dropped), "request_failed")).toBe(true);
    expect(runs.map((run) => run.options.stdin)).toEqual(["Uno."]);
  });

  test("says what is missing when Piper or the voice is not on the machine", async () => {
    const runs: Run[] = [];
    const noVoice = await caught(createSpeaker(options(piperRunner(runs)))("Hola.", voice));
    expect(isEvaError(noVoice) && noVoice.code).toBe("voice_unavailable");
    expect(String(noVoice)).toContain("es_ES-davefx-medium");
    installVoice();
    const noPiper = await caught(createSpeaker(options(piperRunner(runs), null))("Hola.", voice));
    expect(isEvaError(noPiper) && noPiper.code).toBe("voice_unavailable");
    expect(String(noPiper)).toContain("Piper");
    expect(runs).toHaveLength(0);
  });

  test("refuses a text longer than a part, and an empty one", async () => {
    installVoice();
    const speak = createSpeaker(options(piperRunner([])));
    expect(await caught(speak("a".repeat(maxSpokenCharacters + 1), voice))).not.toBeNull();
    expect(await caught(speak("   ", voice))).not.toBeNull();
  });

  test("a failed run names Piper's last line, and leaves no audio", async () => {
    installVoice();
    const speak = createSpeaker(options(piperRunner([], 1, "first\n[error] the model is broken\n")));
    const failed = await caught(speak("Hola.", voice));
    expect(isEvaError(failed) && failed.code).toBe("process_failed");
    expect(String(failed)).toContain("the model is broken");
    expect(existsSync(join(home, "state")) ? readdirSync(join(home, "state")) : []).toEqual([]);
  });
});
