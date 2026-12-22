import { afterEach, describe, expect, test } from "bun:test";
import {
  chosenVoicesFrom,
  readChosenVoices,
  saveChosenVoice,
  voiceFor,
  voicesOf,
  type VoiceInfo,
} from "../../../../../../src/frontends/web/client/voice/read-aloud-voices.ts";

const voice = (name: string, lang: string, extra: Partial<VoiceInfo> = {}): VoiceInfo => ({
  id: name,
  name,
  lang,
  local: true,
  isDefault: false,
  ...extra,
});

describe("voicesOf", () => {
  test("gives the voices of a language, the best first", () => {
    const voices = [
      voice("English", "en-US"),
      voice("Spanish basic", "es-ES"),
      voice("Microsoft Elvira Online (Natural)", "es-ES", { local: false }),
      voice("Mexican", "es_MX"),
    ];
    expect(voicesOf(voices, "es").map((found) => found.name)).toEqual([
      "Microsoft Elvira Online (Natural)",
      "Spanish basic",
      "Mexican",
    ]);
  });
});

test("puts a voice of this device before a Google voice of Chrome, which tells no word", () => {
  const voices = [voice("Google español", "es-ES", { local: false, isDefault: true }), voice("Mónica", "es-ES")];
  expect(voicesOf(voices, "es")[0]?.name).toBe("Mónica");
});

describe("voicesOf with a region", () => {
  test("puts a voice of the region first, as pt-BR before pt-PT", () => {
    const voices = [voice("Portugal (Natural)", "pt-PT"), voice("Brasil", "pt_BR")];
    expect(voicesOf(voices, "pt-BR").map((found) => found.name)).toEqual(["Brasil", "Portugal (Natural)"]);
  });
});

describe("voiceFor", () => {
  const voices = [voice("Basic", "es-ES"), voice("Premium Mónica", "es-ES"), voice("Daniel", "en-GB")];

  test("takes the voice that the person chose for the language", () => {
    expect(voiceFor(voices, "es", { es: "Basic" })?.name).toBe("Basic");
  });

  test("takes the best voice when the chosen one is gone", () => {
    expect(voiceFor(voices, "es", { es: "Gone" })?.name).toBe("Premium Mónica");
    expect(voiceFor(voices, "es", {})?.name).toBe("Premium Mónica");
  });

  test("gives null when the browser has no voice for the language", () => {
    expect(voiceFor(voices, "de", {})).toBeNull();
  });
});

describe("chosenVoicesFrom", () => {
  test("keeps only text values", () => {
    expect(chosenVoicesFrom('{"es":"Basic","en":3}')).toEqual({ es: "Basic" });
    expect(chosenVoicesFrom("not json")).toEqual({});
    expect(chosenVoicesFrom(null)).toEqual({});
  });
});

describe("the stored choices", () => {
  afterEach(() => Reflect.deleteProperty(globalThis, "localStorage"));

  function useStorage(storage: unknown): void {
    Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
  }

  test("a browser keeps a voice for each language, and null forgets it", () => {
    const items = new Map<string, string>();
    useStorage({
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
    });
    saveChosenVoice("es", "Basic");
    saveChosenVoice("en", "Daniel");
    expect(readChosenVoices()).toEqual({ es: "Basic", en: "Daniel" });
    saveChosenVoice("es", null);
    expect(readChosenVoices()).toEqual({ en: "Daniel" });
  });

  test("a browser that refuses storage keeps no choice, and nothing fails", () => {
    const blocked = (): never => {
      throw new Error("blocked");
    };
    useStorage({ getItem: blocked, setItem: blocked });
    expect(readChosenVoices()).toEqual({});
    expect(() => saveChosenVoice("es", "Basic")).not.toThrow();
  });
});
