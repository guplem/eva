import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InstallLock } from "../../../../src/core/engine-install/install-lock.ts";
import { defaultConfig, homePaths, type EvaConfig } from "../../../../src/core/settings/home.ts";
import { LiveSettings } from "../../../../src/core/settings/live-settings.ts";
import { Voice, type VoiceOptions } from "../../../../src/core/voice/voice.ts";
import type { ProcessRunner } from "../../../../src/shared/process-runner.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-voice-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

const noProgram: ProcessRunner = { run: () => Promise.reject(new Error("no program")) };

function make(voice: Partial<EvaConfig["voice"]> = {}, overrides: Partial<VoiceOptions> = {}): Voice {
  const paths = homePaths(home);
  const config: EvaConfig = { ...defaultConfig, voice: { ...defaultConfig.voice, ...voice } };
  return new Voice({
    paths,
    startVoice: config.voice,
    live: new LiveSettings({
      paths,
      config,
      secrets: {},
      redactor: new Redactor(),
      readVaultRemote: () => Promise.resolve(null),
      engines: [],
    }),
    runner: noProgram,
    gitEnvironment: {},
    processEnvironment: {},
    now: () => new Date("2026-10-14T10:30:00Z"),
    redact: (text) => text,
    lock: new InstallLock(),
    workRuns: () => false,
    installInputs: () => ({
      runner: noProgram,
      environment: {},
      platform: "linux",
      arch: "x64",
      homeFolder: home,
    }),
    missingParts: () => Promise.resolve([]),
    toolPlaces: { platform: "linux", userHome: home },
    arch: "x64",
    programPlaces: { which: (name) => `/bin/${name}`, exists: () => false },
    ...overrides,
  });
}

function failureOf(work: Promise<unknown>): Promise<unknown> {
  return work.catch((error: unknown) => error);
}

describe("Voice", () => {
  test("`transcribe` works on its own, as the Telegram bot gets it", async () => {
    const { transcribe } = make({ modelPath: null });
    expect(await failureOf(transcribe(new Uint8Array([1])))).toMatchObject({ code: "voice_unavailable" });
  });

  test("a followed note ends its wait when the transcription fails", async () => {
    const voice = make({ modelPath: join(home, "model.bin") });
    const done = failureOf(voice.transcribeNote(new Uint8Array([1]), "note"));
    expect(voice.noteWait("note")).not.toBeNull();
    expect(voice.noteWait("other")).toBeNull();
    expect(await done).toBeInstanceOf(Error);
    expect(voice.noteWait("note")).toBeNull();
  });

  test("voice notes are on with the model of the live settings and both programs of the start", () => {
    const modelPath = join(home, "model.bin");
    const voice = make({ modelPath });
    expect(voice.modelPath()).toBe(modelPath);
    expect(voice.notesOn()).toBe(false);
    writeFileSync(modelPath, "model");
    expect(voice.notesOn()).toBe(true);
    expect(make({ modelPath }, { programPlaces: { which: () => null, exists: () => false } }).notesOn()).toBe(false);
    expect(make({ modelPath: null }).notesOn()).toBe(false);
  });

  test("an install names the running install before the running chat, and frees its own lock", async () => {
    const lock = new InstallLock();
    const voice = make({}, { lock, workRuns: () => true });
    lock.take();
    const busy = { ok: false, message: "Eva is installing another tool. Try again when it is done." };
    expect(await voice.installNotes()).toEqual(busy);
    expect(await voice.installReadAloud()).toEqual(busy);
    expect(lock.taken).toBe(true);
    lock.release();
    expect((await voice.installNotes()).message).toContain("when no chat runs a turn");
    // Nothing is missing, so the install ends well.
    expect((await make({}, { lock }).installNotes()).ok).toBe(true);
    expect(lock.taken).toBe(false);
  });

  test("an unknown voice and a language with no voice fail with their own codes", async () => {
    const voice = make();
    expect(await failureOf(voice.speakText("Hi", { voice: "nobody" }))).toMatchObject({ code: "request_failed" });
    expect(await failureOf(voice.speakText("Hi", {}))).toMatchObject({ code: "voice_unavailable" });
  });
});
