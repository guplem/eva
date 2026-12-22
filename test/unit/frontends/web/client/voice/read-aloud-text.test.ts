import { describe, expect, test } from "bun:test";
import {
  detectLanguage,
  languagesToRead,
  readingOf,
  readingTimeMs,
  wordAt,
} from "../../../../../../src/frontends/web/client/voice/read-aloud-text.ts";

describe("detectLanguage", () => {
  const all = ["en", "es", "ca", "fr", "de", "it", "pt", "nl"];

  test("tells the usual languages apart by their common words", () => {
    expect(detectLanguage("The plan is ready and the files are in the vault.", all)).toBe("en");
    expect(detectLanguage("El plan está listo y los archivos están en el vault.", all)).toBe("es");
    expect(detectLanguage("El pla està llest i els fitxers són a la carpeta.", all)).toBe("ca");
    expect(detectLanguage("Le plan est prêt et les fichiers sont dans le dossier.", all)).toBe("fr");
    expect(detectLanguage("Der Plan ist fertig und die Dateien sind im Ordner.", all)).toBe("de");
  });

  test("a word that several languages share counts less than a word of one language", () => {
    expect(detectLanguage("Voy a la casa de la playa", ["es", "ca"])).toBe("es");
    expect(detectLanguage("Voy a ver a los niños", ["es", "pt"])).toBe("es");
    expect(detectLanguage("Quiero ir a la playa o a la montaña", ["es", "ca", "pt"])).toBe("es");
  });

  test("one common word is not enough: a short line such as 'Done. No errors.' keeps the language it had", () => {
    expect(detectLanguage("Done. No errors.", ["en", "es"])).toBeNull();
    const reading = readingOf(["The plan is ready for you.", "Done. No errors."], ["en", "es"]);
    expect(reading.parts.map((part) => part.language)).toEqual(["en", "en"]);
  });

  test("knows English contractions and the elisions of Catalan, French and Italian", () => {
    expect(detectLanguage("It’s fine, I don’t mind.", ["es", "en"])).toBe("en");
    expect(detectLanguage("L'any que ve farem d'una altra manera.", ["es", "ca"])).toBe("ca");
  });

  test("picks only among the chosen languages", () => {
    expect(detectLanguage("Le plan est prêt et les fichiers sont là.", ["en", "es"])).not.toBe("fr");
  });

  test("gives null when no word is known", () => {
    expect(detectLanguage("OK 42", all)).toBeNull();
    expect(detectLanguage("", all)).toBeNull();
  });
});

describe("languagesToRead", () => {
  test("uses the chosen languages first", () => {
    expect(languagesToRead(["ca", "es"], "French", ["en-US"])).toEqual(["ca", "es"]);
  });

  test("with none chosen, uses Eva's answer language, then the known languages of the browser", () => {
    expect(languagesToRead([], "Spanish", ["en-US"])).toEqual(["es", "en"]);
    expect(languagesToRead([], "español", ["es-ES", "en"])).toEqual(["es", "en"]);
  });

  test("with no known answer language, uses the known languages of the browser, then English", () => {
    expect(languagesToRead([], null, ["es-ES", "es", "ja", "en-GB"])).toEqual(["es", "en"]);
    expect(languagesToRead([], "Japanese", ["ja"])).toEqual(["en"]);
  });
});

describe("readingOf", () => {
  test("finds each word with its place in the text", () => {
    const reading = readingOf(["Hola, ¿qué tal?"], ["es"]);
    expect(reading.words.map((word) => reading.text.slice(word.start, word.end))).toEqual(["Hola", "qué", "tal"]);
  });

  test("gives each paragraph its own language", () => {
    const reading = readingOf(["The plan is ready for you.", "El plan está listo para ti."], ["en", "es"]);
    expect(reading.parts.map((part) => part.language)).toEqual(["en", "es"]);
  });

  test("a paragraph with no known word takes the language of the paragraph before it", () => {
    const reading = readingOf(["El plan está listo para ti.", "OK 42"], ["en", "es"]);
    expect(reading.parts.map((part) => part.language)).toEqual(["es", "es"]);
  });

  test("joins whole sentences into parts of about 160 characters, and never splits a sentence", () => {
    const sentence = "This is a sentence of about forty chars. ";
    const reading = readingOf([sentence.repeat(10).trim()], ["en"]);
    expect(reading.parts.length).toBeGreaterThan(1);
    for (const part of reading.parts) {
      const text = reading.text.slice(part.start, part.end);
      expect(text.length).toBeLessThanOrEqual(160);
      expect(text.trim().endsWith(".")).toBe(true);
    }
  });

  test("splits a very long sentence between words", () => {
    const reading = readingOf(["word ".repeat(120).trim()], ["en"]);
    expect(reading.parts.length).toBeGreaterThan(1);
    const texts = reading.parts.map((part) => reading.text.slice(part.start, part.end));
    expect(texts.every((text) => !text.startsWith("ord"))).toBe(true);
    expect(texts.join(" ")).toBe("word ".repeat(120).trim());
  });

  test("never drops the text of a long word, such as a link", () => {
    const long = "x".repeat(450);
    const reading = readingOf([`See ${long} now.`], ["en"]);
    const spoken = reading.parts.map((part) => reading.text.slice(part.start, part.end)).join(" ");
    expect(spoken).toBe(`See ${long} now.`);
  });

  test("keeps a word with an accent written as a combining mark whole", () => {
    const reading = readingOf(["cafe\u0301 caliente"], ["es"]);
    expect(reading.words).toHaveLength(2);
  });

  test("skips an empty paragraph", () => {
    expect(readingOf(["", "  ", "Hi there."], ["en"]).parts).toHaveLength(1);
  });

  test("the first word of each part is the part's start", () => {
    const reading = readingOf(["One. Two.", "Three."], ["en"]);
    for (const part of reading.parts) expect(reading.words[part.firstWord]?.start).toBe(part.start);
  });
});

describe("wordAt", () => {
  const reading = readingOf(["Hello big world"], ["en"]);

  test("gives the word that holds a place in the text, or the word before a gap", () => {
    expect(wordAt(reading.words, 0)).toBe(0);
    expect(wordAt(reading.words, 7)).toBe(1);
    expect(wordAt(reading.words, 9)).toBe(1);
    expect(wordAt(reading.words, 10)).toBe(2);
    expect(wordAt(reading.words, 999)).toBe(2);
  });
});

describe("readingTimeMs", () => {
  test("a faster speed takes less time", () => {
    expect(readingTimeMs(150, 1)).toBe(10_000);
    expect(readingTimeMs(150, 2)).toBe(5_000);
  });
});
