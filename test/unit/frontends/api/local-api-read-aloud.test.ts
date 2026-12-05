import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { maxSpokenCharacters } from "../../../../src/core/voice/speaker.ts";
import { findSpeechVoice, speechVoiceFiles } from "../../../../src/core/voice/speech-voices.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { startLocalApi } from "../../../../src/frontends/api/local-api.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import { call, headers, home, json, token, useLocalApiFixture } from "../../../support/local-api-fixture.ts";

useLocalApiFixture();

interface Voices {
  piper: boolean;
  voices: { id: string; language: string; onDisk: boolean; inUse: boolean }[];
  download: unknown;
  problem: string | null;
}

describe("read aloud on Eva's computer (#1253)", () => {
  test("a machine with no Piper lists its voices, refuses a part, and refuses a voice that is not in the list", async () => {
    const list = await json<Voices>(await call("/api/speech-voices"));
    expect(list.piper).toBe(false);
    expect(list.voices.map((voice) => voice.id)).toContain("es_ES-davefx-medium");
    const part = await call("/api/speech", { method: "POST", body: { text: "Hola.", language: "es" } });
    expect(part.status).toBe(409);
    expect((await json<{ code: string }>(part)).code).toBe("voice_unavailable");
    expect((await json<{ ok: boolean }>(await call("/api/speech-voices/x", { method: "DELETE" }))).ok).toBe(false);
    // A path is never a voice id.
    expect((await call("/api/speech-voices/..%2F..%2Fetc", { method: "POST", body: {} })).status).toBe(404);
    expect((await call("/api/speech", { method: "POST", body: { language: "es" } })).status).toBe(400);
  });

  test("the Piper install answers with what happened", async () => {
    const result = await json<{ ok: boolean; message: string }>(
      await call("/api/speech/install", { method: "POST", body: {} }),
    );
    // The fixture's Piper release is on a closed port, or this platform has no build.
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Piper");
  });

  test("a part comes back as WAV audio, and a text longer than a part is refused", async () => {
    const piper = join(home, "speech-bin", "piper");
    mkdirSync(join(piper, ".."), { recursive: true });
    writeFileSync(piper, "pretend");
    const voice = findSpeechVoice("es_ES-davefx-medium");
    if (voice === null) throw new Error("The list has no Spanish voice.");
    const files = speechVoiceFiles(home, voice);
    mkdirSync(join(files.model, ".."), { recursive: true });
    writeFileSync(files.model, "model");
    writeFileSync(files.config, "config");
    const speaking = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: null, speech: { piperExecutable: piper, voices: {} } },
      secrets: {},
      engines: [new FakeEngine()],
      runner: {
        run: (command, options) => {
          writeFileSync(command[command.indexOf("--output_file") + 1] ?? "", `RIFF ${options.stdin ?? ""}`);
          return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
        },
      },
      processEnvironment: gitEnvironment,
      now: () => new Date("2026-10-14T10:30:00Z"),
      basePrompt: "Base.",
    });
    const speakingApi = startLocalApi({
      eva: speaking,
      port: 0,
      token,
      extraHosts: [],
      allowedTailscaleIdentities: [],
    });
    const speak = (body: unknown): Promise<Response> =>
      fetch(`${speakingApi.url}/api/speech`, {
        method: "POST",
        headers: headers({ "content-type": "application/json" }),
        body: JSON.stringify(body),
      });
    try {
      const status = await json<{ readAloudLocal: boolean }>(
        await fetch(`${speakingApi.url}/api/status`, { headers: headers() }),
      );
      expect(status.readAloudLocal).toBe(true);
      const part = await speak({ text: "Hola.", language: "es" });
      expect(part.headers.get("content-type")).toBe("audio/wav");
      expect(await part.text()).toBe("RIFF Hola.");
      const sample = await speak({ text: "Hola.", voice: "es_ES-davefx-medium" });
      expect(await sample.text()).toBe("RIFF Hola.");
      expect((await speak({ text: "a".repeat(maxSpokenCharacters + 1), language: "es" })).status).toBe(413);
    } finally {
      speakingApi.stop();
      speaking.stop();
    }
  });
});
