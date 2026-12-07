import { describe, expect, test } from "bun:test";
import {
  receivedFileNote,
  receivedVaultPath,
  shownWords,
  splitReceivedFiles,
} from "../../../src/shared/received-files.ts";

describe("receivedFileNote", () => {
  test("the note tells the agent where a received file is", () => {
    expect(receivedFileNote(".eva/scratch/received/a-1.jpg")).toBe(
      "[The person sent a file, saved as .eva/scratch/received/a-1.jpg]",
    );
  });

  test("a chat in a project folder learns that the file is temporary", () => {
    expect(receivedFileNote("/vault/.eva/scratch/received/p/a-1.jpg", true)).toBe(
      "[The person sent a file, saved as /vault/.eva/scratch/received/p/a-1.jpg. It is temporary and read-only: to keep it, copy it into the project folder.]",
    );
  });
});

describe("splitReceivedFiles", () => {
  test("takes the note lines out of the text and keeps the path of each file", () => {
    const message = `What is this?\n\n${receivedFileNote(".eva/scratch/received/a-1.jpg")}\n${receivedFileNote(
      ".eva/scratch/received/b-2.pdf",
    )}`;
    expect(splitReceivedFiles(message)).toEqual({
      text: "What is this?",
      files: [".eva/scratch/received/a-1.jpg", ".eva/scratch/received/b-2.pdf"],
    });
  });

  test("reads the longer note of a chat in a project folder", () => {
    const note = receivedFileNote("C:\\vault\\.eva\\scratch\\received\\p\\a-1.png", true);
    expect(splitReceivedFiles(note)).toEqual({ text: "", files: ["C:\\vault\\.eva\\scratch\\received\\p\\a-1.png"] });
  });

  test("leaves a note inside a sentence and a text with no note as they are", () => {
    const quoted = "He wrote [The person sent a file, saved as x.jpg] in the log.";
    expect(splitReceivedFiles(quoted)).toEqual({ text: quoted, files: [] });
    expect(splitReceivedFiles("  Hello  ")).toEqual({ text: "  Hello  ", files: [] });
  });

  test("reads a note on a line that ends with a carriage return", () => {
    const message = `Look\r\n${receivedFileNote(".eva/scratch/received/a-1.jpg")}\r\n`;
    expect(splitReceivedFiles(message)).toEqual({ text: "Look", files: [".eva/scratch/received/a-1.jpg"] });
  });

  test("keeps the other note lines, such as a mention", () => {
    const mention = "[@file:Notes/a.md is the file Notes/a.md of the vault]";
    const message = `Read this\n\n${mention}\n${receivedFileNote(".eva/scratch/received/a-1.jpg")}`;
    expect(splitReceivedFiles(message)).toEqual({
      text: `Read this\n\n${mention}`,
      files: [".eva/scratch/received/a-1.jpg"],
    });
  });
});

describe("receivedVaultPath", () => {
  test("a path in a scratch folder is a vault path", () => {
    expect(receivedVaultPath(".eva/scratch/received/a-1.jpg")).toBe(".eva/scratch/received/a-1.jpg");
    // A vault from before #767 kept the files in `Scratch/`.
    expect(receivedVaultPath("Scratch/received/a-1.jpg")).toBe("Scratch/received/a-1.jpg");
    expect(receivedVaultPath(".EVA/Scratch/received/a-1.jpg")).toBe(".EVA/Scratch/received/a-1.jpg");
    expect(receivedVaultPath("/vault/.Eva/scratch/received/a-1.jpg")).toBe(".Eva/scratch/received/a-1.jpg");
  });

  test("the full path of a chat in a project folder gives the part from the vault root", () => {
    expect(receivedVaultPath("/vault/.eva/scratch/received/p-1/a-1.jpg")).toBe(".eva/scratch/received/p-1/a-1.jpg");
    expect(receivedVaultPath("C:\\vault\\.eva\\scratch\\received\\p-1\\a-1.jpg")).toBe(
      ".eva/scratch/received/p-1/a-1.jpg",
    );
  });

  test("a path in a clone is not a vault path", () => {
    expect(receivedVaultPath(".mentions/a-1.jpg")).toBeNull();
    expect(receivedVaultPath("/elsewhere/a-1.jpg")).toBeNull();
  });
});

describe("shownWords", () => {
  test("gives the person's words, or the name of each file when the message has none", () => {
    const note = receivedFileNote(".eva/scratch/received/a-1.jpg");
    expect(shownWords(`Look\n\n${note}`)).toBe("Look");
    expect(shownWords(`${note}\n${receivedFileNote("C:\\vault\\.eva\\scratch\\received\\p\\b-2.pdf", true)}`)).toBe(
      "a-1.jpg, b-2.pdf",
    );
    expect(shownWords("hi")).toBe("hi");
  });
});
