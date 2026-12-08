import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  findSpeechVoice,
  speechVoiceFiles,
  speechVoiceFolder,
  speechVoices,
  speechVoicesOf,
} from "../../../../src/core/voice/speech-voices.ts";
import { readAloudLanguages } from "../../../../src/shared/read-aloud.ts";

describe("speechVoices", () => {
  test("has a voice for each language that read aloud knows", () => {
    for (const language of readAloudLanguages) expect(speechVoicesOf(language.code).length).toBeGreaterThan(0);
  });

  test("gives each voice a plain id, a pinned checksum and a size for each of its two files", () => {
    const ids = new Set<string>();
    for (const voice of speechVoices) {
      expect(voice.id).toMatch(/^[a-z]{2}_[A-Z]{2}-[a-z0-9_]+-(x_low|low|medium|high)$/);
      ids.add(voice.id);
      for (const file of [voice.model, voice.config]) {
        expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(file.sizeBytes).toBeGreaterThan(0);
      }
      expect(voice.model.path.endsWith(".onnx")).toBe(true);
      expect(voice.config.path).toBe(`${voice.model.path}.json`);
    }
    expect(ids.size).toBe(speechVoices.length);
  });

  test("reads each language with a woman's voice first, and offers a man's voice too (#1286)", () => {
    for (const language of readAloudLanguages) {
      const genders = speechVoicesOf(language.code).map((voice) => voice.gender);
      // Piper v1.0.0 has no woman's voice in Portuguese.
      if (language.code === "pt") {
        expect(genders.every((gender) => gender === "man")).toBe(true);
        continue;
      }
      expect(genders[0]).toBe("woman");
      expect(genders).toContain("man");
    }
  });

  test("reads each language with the owner's voice first (#1350)", () => {
    const first = readAloudLanguages.map((language) => speechVoicesOf(language.code)[0]?.id);
    expect(first).toEqual([
      "en_US-amy-medium",
      "es_MX-claude-high",
      "ca_ES-upc_ona-medium",
      "fr_FR-siwis-medium",
      "de_DE-kerstin-low",
      "it_IT-paola-medium",
      "pt_BR-faber-medium",
      "nl_BE-nathalie-medium",
    ]);
  });

  test("finds a voice by its id only", () => {
    expect(findSpeechVoice("es_ES-davefx-medium")?.language).toBe("es");
    expect(findSpeechVoice("../../secret")).toBeNull();
    expect(speechVoicesOf("pt-BR").map((voice) => voice.id)).toContain("pt_BR-faber-medium");
  });

  test("keeps the files of each voice in the speech folder of the instance, named by the plain id", () => {
    const voice = findSpeechVoice("pt_PT-tugao-medium");
    if (voice === null) throw new Error("The list has no pt_PT voice.");
    expect(speechVoiceFolder(join("home", "eva"))).toBe(join("home", "eva", "speech"));
    expect(speechVoiceFiles(join("home", "eva"), voice)).toEqual({
      model: join("home", "eva", "speech", "pt_PT-tugao-medium.onnx"),
      config: join("home", "eva", "speech", "pt_PT-tugao-medium.onnx.json"),
    });
  });
});
