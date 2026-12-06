import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SpeechVoiceProgress } from "../../../../src/core/engine-install/voice-install.ts";
import { SpeechVoiceChooser, type SpeechVoiceChooserOptions } from "../../../../src/core/voice/speech-voice-chooser.ts";
import { speechVoiceFiles, type SpeechVoice } from "../../../../src/core/voice/speech-voices.ts";

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-speech-chooser-"));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function placeVoice(id: string): void {
  const files = speechVoiceFiles(home, { id } as SpeechVoice);
  mkdirSync(join(files.model, ".."), { recursive: true });
  writeFileSync(files.model, "model");
  writeFileSync(files.config, "config");
}

interface Setup {
  readonly chooser: SpeechVoiceChooser;
  readonly saved: Readonly<Record<string, string | undefined>>[];
  readonly finish: () => void;
  readonly fail: (error: Error) => void;
  readonly progress: (progress: SpeechVoiceProgress) => void;
  readonly lock: { held: boolean };
}

function setup(extra: Partial<SpeechVoiceChooserOptions> = {}): Setup {
  const saved: Readonly<Record<string, string | undefined>>[] = [];
  let chosen: Readonly<Record<string, string | undefined>> = {};
  const lock = { held: false };
  let finish = (): void => undefined;
  let fail = (_error: Error): void => undefined;
  let progress = (_progress: SpeechVoiceProgress): void => undefined;
  const chooser = new SpeechVoiceChooser({
    homeRoot: home,
    chosen: () => chosen,
    saveChosen: (next) => {
      chosen = next;
      saved.push(next);
    },
    download: (voice, onProgress) =>
      new Promise<void>((resolve, reject) => {
        progress = onProgress;
        finish = () => {
          placeVoice(voice.id);
          resolve();
        };
        fail = reject;
      }),
    lock: {
      take: () => {
        if (lock.held) return false;
        lock.held = true;
        return true;
      },
      release: () => {
        lock.held = false;
      },
    },
    redact: (text) => text.replaceAll(home, "~"),
    piperFound: () => true,
    ...extra,
  });
  return {
    chooser,
    saved,
    finish: () => finish(),
    fail: (error) => fail(error),
    progress: (value) => progress(value),
    lock,
  };
}

describe("SpeechVoiceChooser", () => {
  test("lists each voice with its size, and none on the disk at first", () => {
    const { chooser } = setup();
    const list = chooser.list();
    expect(list.piper).toBe(true);
    const spanish = list.voices.find((voice) => voice.id === "es_ES-davefx-medium");
    expect(spanish).toMatchObject({ language: "es", gender: "man", onDisk: false, inUse: false });
    expect(spanish?.sizeBytes).toBeGreaterThan(60_000_000);
  });

  test("uses the first voice on the disk for a language with no choice, and a chosen one before it", () => {
    const { chooser } = setup();
    expect(chooser.voiceFor("es")).toBeNull();
    placeVoice("es_MX-claude-high");
    expect(chooser.voiceFor("es-ES")?.id).toBe("es_MX-claude-high");
    placeVoice("es_ES-davefx-medium");
    expect(chooser.choose("es_ES-davefx-medium").ok).toBe(true);
    expect(chooser.voiceFor("es")?.id).toBe("es_ES-davefx-medium");
    expect(chooser.list().voices.find((voice) => voice.inUse)?.id).toBe("es_ES-davefx-medium");
  });

  test("keeps reading with a voice on the disk when the first voice of its language is another one (#1286)", () => {
    const { chooser } = setup();
    placeVoice("es_ES-davefx-medium");
    expect(chooser.voiceToRead("es")?.id).toBe("es_ES-davefx-medium");
    expect(chooser.list().download).toBeNull();
  });

  test("downloads a missing voice in the background, shows its share, then uses it", async () => {
    const { chooser, saved, finish, progress, lock } = setup();
    const answer = chooser.choose("ca_ES-upc_ona-medium");
    expect(answer).toMatchObject({ ok: true, started: true });
    expect(lock.held).toBe(true);
    // The download starts one tick after the answer.
    await Bun.sleep(0);
    progress({ receivedBytes: 10, totalBytes: 100 });
    expect(chooser.list().download).toEqual({ id: "ca_ES-upc_ona-medium", receivedBytes: 10, totalBytes: 100 });
    expect(chooser.choose("es_ES-davefx-medium").ok).toBe(false);
    finish();
    await chooser.idle();
    expect(saved.at(-1)).toEqual({ ca: "ca_ES-upc_ona-medium" });
    expect(chooser.list().download).toBeNull();
    expect(lock.held).toBe(false);
  });

  test("a failed download names the problem, with no home folder, and frees the lock", async () => {
    const { chooser, fail, lock } = setup();
    chooser.choose("ca_ES-upc_ona-medium");
    await Bun.sleep(0);
    fail(new Error(`no space in ${home}`));
    await chooser.idle();
    expect(chooser.list().problem).toBe("no space in ~");
    expect(lock.held).toBe(false);
  });

  test("waits for another install, and refuses a voice that is not in the list", () => {
    const { chooser, lock } = setup();
    lock.held = true;
    expect(chooser.choose("ca_ES-upc_ona-medium").ok).toBe(false);
    expect(chooser.choose("../../etc").ok).toBe(false);
  });

  test("deletes both files of a voice, and its language then reads with its other voice", () => {
    const { chooser } = setup();
    placeVoice("es_ES-davefx-medium");
    placeVoice("es_MX-claude-high");
    chooser.choose("es_ES-davefx-medium");
    expect(chooser.remove("es_ES-davefx-medium").ok).toBe(true);
    const files = speechVoiceFiles(home, { id: "es_ES-davefx-medium" } as SpeechVoice);
    expect(existsSync(files.model) || existsSync(files.config)).toBe(false);
    expect(chooser.voiceFor("es")?.id).toBe("es_MX-claude-high");
    expect(chooser.list().voices.find((voice) => voice.id === "es_ES-davefx-medium")?.inUse).toBe(false);
    expect(chooser.remove("es_ES-davefx-medium").ok).toBe(false);
  });

  test("the first reading of a language with no voice downloads its first voice, and the next one uses it (#1269)", async () => {
    const { chooser, finish, saved } = setup();
    expect(chooser.voiceToRead("ca")).toBeNull();
    expect(chooser.list().download?.id).toBe("ca_ES-upc_ona-medium");
    // A second part during the download starts no other download.
    expect(chooser.voiceToRead("ca")).toBeNull();
    // The download starts one tick after the answer.
    await Bun.sleep(0);
    finish();
    await chooser.idle();
    expect(saved.at(-1)).toEqual({ ca: "ca_ES-upc_ona-medium" });
    expect(chooser.voiceToRead("ca")?.id).toBe("ca_ES-upc_ona-medium");
  });

  test("the first reading downloads nothing after a failed download, nor for a language whose voice was chosen and deleted", async () => {
    const failed = setup();
    failed.chooser.voiceToRead("ca");
    await Bun.sleep(0);
    failed.fail(new Error("No space left."));
    await failed.chooser.idle();
    expect(failed.chooser.voiceToRead("ca")).toBeNull();
    expect(failed.chooser.list().download).toBeNull();
    expect(failed.chooser.list().problem).toBe("No space left.");

    const deleted = setup();
    placeVoice("es_MX-claude-high");
    deleted.chooser.choose("es_MX-claude-high");
    deleted.chooser.remove("es_MX-claude-high");
    expect(deleted.chooser.voiceToRead("es")).toBeNull();
    expect(deleted.chooser.list().download).toBeNull();
  });

  test("the first reading downloads nothing with no Piper, during another install, or for a language with no voice", () => {
    expect(setup({ piperFound: () => false }).chooser.voiceToRead("ca")).toBeNull();
    const busy = setup();
    busy.lock.held = true;
    expect(busy.chooser.voiceToRead("ca")).toBeNull();
    expect(busy.chooser.list().download).toBeNull();
    const unknown = setup();
    expect(unknown.chooser.voiceToRead("xx")).toBeNull();
    expect(unknown.chooser.list().download).toBeNull();
  });

  test("says when Piper is missing", () => {
    expect(setup({ piperFound: () => false }).chooser.list().piper).toBe(false);
  });

  test("says when Piper has no build for this computer, so the page offers no install", () => {
    expect(setup().chooser.list().supported).toBe(true);
    expect(setup({ piperBuilt: false }).chooser.list().supported).toBe(false);
  });
});
