import { describe, expect, test } from "bun:test";
import { readAloudFrom, readAloudLanguages, readAloudSpeeds } from "../../../src/shared/read-aloud.ts";

describe("readAloudFrom", () => {
  test("keeps each good value", () => {
    const settings = { speed: 1.25, scope: "turn" as const, autoRead: "always" as const, languages: ["es", "en"] };
    expect(readAloudFrom(settings)).toEqual(settings);
  });

  test("gives the default of each bad or missing value", () => {
    expect(readAloudFrom({ speed: "fast", scope: 1, autoRead: "sometimes" })).toEqual({
      speed: 1,
      scope: "last",
      autoRead: "never",
      languages: [],
    });
    expect(readAloudFrom("loud")).toEqual({ speed: 1, scope: "last", autoRead: "never", languages: [] });
  });

  test("keeps each language code once, and leaves out a bad one", () => {
    expect(readAloudFrom({ languages: ["es", "es", 3, "", "x".repeat(40), "pt-BR"] }).languages).toEqual([
      "es",
      "pt-BR",
    ]);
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
