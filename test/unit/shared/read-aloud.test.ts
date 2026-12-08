import { describe, expect, test } from "bun:test";
import { languageCodeOf, readAloudFrom, readAloudLanguages, readAloudSpeeds } from "../../../src/shared/read-aloud.ts";

describe("readAloudFrom", () => {
  test("keeps each good value", () => {
    const settings = {
      speed: 1.25,
      scope: "turn" as const,
      autoRead: "always" as const,
      languages: ["es", "en"],
      engine: "local" as const,
    };
    expect(readAloudFrom(settings)).toEqual(settings);
  });

  test("gives the default of each bad or missing value", () => {
    expect(readAloudFrom({ speed: "fast", scope: 1, autoRead: "sometimes", engine: "cloud" })).toEqual({
      speed: 1.25,
      scope: "last",
      autoRead: "voiceNote",
      languages: [],
      engine: "local",
    });
    expect(readAloudFrom("loud")).toEqual({
      speed: 1.25,
      scope: "last",
      autoRead: "voiceNote",
      languages: [],
      engine: "local",
    });
  });

  test("keeps each language code once, and leaves out a bad one", () => {
    expect(readAloudFrom({ languages: ["es", "es", 3, "", "x".repeat(40), "pt-BR"] }).languages).toEqual([
      "es",
      "pt-BR",
    ]);
  });
});

describe("keys of a newer Eva", () => {
  test("stay, so a save of an older Eva does not drop a choice that a newer one made", () => {
    expect(readAloudFrom({ speed: 1, pitch: 2 })).toMatchObject({ speed: 1, pitch: 2 });
  });

  test("a language code in capitals is read as its usual form", () => {
    expect(readAloudFrom({ languages: ["ES", "PT-BR"] }).languages).toEqual(["es", "pt-BR"]);
  });
});

describe("languageCodeOf", () => {
  test("finds the code of the answer language, as a person writes it", () => {
    expect(languageCodeOf("Spanish")).toBe("es");
    expect(languageCodeOf(" español ")).toBe("es");
    expect(languageCodeOf("Català")).toBe("ca");
    expect(languageCodeOf("de")).toBe("de");
  });

  test("gives null for a language that read aloud does not know", () => {
    expect(languageCodeOf("Japanese")).toBeNull();
    expect(languageCodeOf(null)).toBeNull();
  });
});

describe("the choices", () => {
  test("every speed is in range, and 1 is one of them", () => {
    expect(readAloudSpeeds).toContain(1);
    expect(readAloudSpeeds.every((speed) => speed >= 0.5 && speed <= 3)).toBe(true);
  });

  test("each language has a code and a name", () => {
    expect(readAloudLanguages.find((language) => language.code === "es")?.name).toBe("Spanish");
  });
});
