import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isEvaError } from "../../../src/shared/errors.ts";
import { type ProcessRunner, systemProcessRunner } from "../../../src/shared/process-runner.ts";
import { FakeEngine } from "../../support/fake-engine.ts";
import { home, start, useEvaTestbed } from "../../support/eva-testbed.ts";

useEvaTestbed();

/** A pretend Piper: a file in the home, and a runner that writes the text it reads as the audio. */
function pretendPiper(): {
  readonly piperExecutable: string;
  readonly runner: ProcessRunner;
  readonly voices: string[];
} {
  const folder = join(home, "pretend-bin");
  mkdirSync(folder, { recursive: true });
  const piperExecutable = join(folder, "piper");
  writeFileSync(piperExecutable, "pretend program");
  const voices: string[] = [];
  const runner: ProcessRunner = {
    run: (command, options) => {
      if (command[0] !== piperExecutable) return systemProcessRunner.run(command, options);
      voices.push(command[command.indexOf("--model") + 1] ?? "");
      writeFileSync(command[command.indexOf("--output_file") + 1] ?? "", `RIFF ${options.stdin ?? ""}`);
      return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
    },
  };
  return { piperExecutable, runner, voices };
}

async function caught(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    return error;
  }
  return null;
}

describe("read aloud on Eva's computer (#1253)", () => {
  test("the first part of a language with no voice downloads its first voice, then the next part reads with it, with no restart (#1269)", async () => {
    const file = new TextEncoder().encode("a pretend voice file");
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(file) });
    const piper = pretendPiper();
    try {
      const instance = start(
        new FakeEngine(),
        { speech: { piperExecutable: piper.piperExecutable, voices: {} } },
        {
          runner: piper.runner,
          toolInstall: {
            speechVoiceSource: `http://127.0.0.1:${String(server.port)}`,
            speechVoiceSha256: createHash("sha256").update(file).digest("hex"),
          },
        },
      );
      expect(instance.voice.speechVoices.list().piper).toBe(true);
      expect(isEvaError(await caught(instance.voice.speakText("Hola.", { language: "es" })), "voice_unavailable")).toBe(
        true,
      );

      expect(instance.voice.speechVoices.list().download?.id).toBe("es_MX-claude-high");
      await instance.voice.speechVoices.idle();
      const saved = JSON.parse(readFileSync(join(home, "config.json"), "utf8")) as {
        speech: { voices: Record<string, string> };
      };
      expect(saved.speech.voices).toEqual({ es: "es_MX-claude-high" });

      const audio = await instance.voice.speakText("Hola.", { language: "es-ES" });
      expect(new TextDecoder().decode(audio)).toBe("RIFF Hola.");
      expect(piper.voices[0]).toEndWith("es_MX-claude-high.onnx");
      // The test text of the card names its voice.
      expect(new TextDecoder().decode(await instance.voice.speakText("Hola.", { voice: "es_MX-claude-high" }))).toBe(
        "RIFF Hola.",
      );
      // A language with no voice on the machine, and a voice that is not in the list.
      expect(
        isEvaError(await caught(instance.voice.speakText("Hello.", { language: "en" })), "voice_unavailable"),
      ).toBe(true);
      await instance.voice.speechVoices.idle();
      expect(
        isEvaError(await caught(instance.voice.speakText("Hola.", { voice: "../../etc" })), "request_failed"),
      ).toBe(true);
    } finally {
      await server.stop(true);
    }
  });

  test("a piper on the PATH is not Eva's Piper: a Linux desktop has a mouse program of that name", () => {
    const instance = start(
      new FakeEngine(),
      {},
      {
        toolPlaces: { platform: "linux", userHome: home, standalone: false },
        voiceProgramPlaces: { which: (name) => `/usr/bin/${name}`, exists: (path) => path.startsWith("/usr/bin/") },
      },
    );
    expect(instance.voice.speechVoices.list().piper).toBe(false);
  });

  test("with no Piper anywhere, the list says so", () => {
    const instance = start(new FakeEngine(), {
      speech: { piperExecutable: join(home, "gone", "piper"), voices: {} },
    });
    expect(instance.voice.speechVoices.list().piper).toBe(false);
  });

  test("the install puts Piper in Eva's own folder, and the list finds it with no restart", async () => {
    const archive = new TextEncoder().encode("a pretend Piper archive");
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(archive) });
    const runner: ProcessRunner = {
      run: (command, options) => {
        if (command[0] === "tar") {
          // The Piper archive keeps its program in a top folder that is also named piper.
          const target = join(command[command.indexOf("-C") + 1] ?? "", "piper");
          mkdirSync(target, { recursive: true });
          writeFileSync(join(target, "piper"), "pretend program");
          return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
        }
        if (command[1] === "--help") return Promise.resolve({ exitCode: 0, stdout: "usage", stderr: "" });
        return systemProcessRunner.run(command, options);
      },
    };
    try {
      const instance = start(
        new FakeEngine(),
        {},
        {
          runner,
          toolPlaces: { platform: "linux", userHome: home, standalone: false },
          toolInstall: {
            arch: "x64",
            piperReleaseUrl: `http://127.0.0.1:${String(server.port)}`,
            piperSha256: createHash("sha256").update(archive).digest("hex"),
          },
        },
      );
      expect(instance.voice.speechVoices.list().piper).toBe(false);
      expect((await instance.voice.installReadAloud()).ok).toBe(true);
      expect(readFileSync(join(home, ".local", "lib", "piper", "piper"), "utf8")).toBe("pretend program");
      expect(instance.voice.speechVoices.list().piper).toBe(true);
    } finally {
      await server.stop(true);
    }
  });
});
