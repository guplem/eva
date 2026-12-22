import { describe, expect, test } from "bun:test";
import {
  editableMessage,
  messageWithFiles,
  pastedFiles,
} from "../../../../../../src/frontends/web/client/composer/attachments.ts";

describe("messageWithFiles (issue 409)", () => {
  test("the notes follow the text after a blank line, one note on each line", () => {
    expect(messageWithFiles(" What is this? ", ["[file a]", "[file b]"])).toBe("What is this?\n\n[file a]\n[file b]");
  });

  test("a message with only files is only the notes, and one with no file is only the text", () => {
    expect(messageWithFiles("  ", ["[file a]"])).toBe("[file a]");
    expect(messageWithFiles(" Hello ", [])).toBe("Hello");
  });
});

describe("pastedFiles", () => {
  const screenshot = new File([new Uint8Array([1, 2, 3])], "image.png", { type: "image/png" });

  test("a pasted image becomes a file to attach", () => {
    expect(pastedFiles({ types: ["Files"], files: [screenshot] })).toEqual([screenshot]);
  });

  test("a paste with text attaches no file, so the text goes into the box", () => {
    expect(pastedFiles({ types: ["text/plain", "Files"], files: [screenshot] })).toEqual([]);
    expect(pastedFiles({ types: ["text/plain"], files: [] })).toEqual([]);
  });
});

describe("editableMessage (#1341)", () => {
  const note = (path: string): string => `[The person sent a file, saved as ${path}]`;

  test("the notes of the sent files become attached files again, and the text goes back to the box", () => {
    const sent = messageWithFiles("What is this?", [note(".eva/scratch/received/a.png"), note("Scratch/b c.pdf")]);
    expect(editableMessage(sent)).toEqual({
      text: "What is this?",
      files: [
        { name: "a.png", note: note(".eva/scratch/received/a.png") },
        { name: "b c.pdf", note: note("Scratch/b c.pdf") },
      ],
    });
  });

  test("a message of files only gives no text, and one with no file gives the text whole", () => {
    expect(editableMessage(note("Scratch/a.png"))).toEqual({
      text: "",
      files: [{ name: "a.png", note: note("Scratch/a.png") }],
    });
    expect(editableMessage("Line one\n\nLine two")).toEqual({ text: "Line one\n\nLine two", files: [] });
  });

  test("the box makes the note of each mention again, so the note of a mention in the text goes", () => {
    const sent = messageWithFiles("Read @file:Notes/plan.md", [
      "[@file:Notes/plan.md is the file Notes/plan.md of the vault]",
    ]);
    expect(editableMessage(sent)).toEqual({ text: "Read @file:Notes/plan.md", files: [] });
  });

  test("a last paragraph that the person typed stays, even when it looks like a note", () => {
    const typed = "Look at this\n\n[@file:Other.md is the file Other.md of the vault]";
    expect(editableMessage(typed)).toEqual({ text: typed, files: [] });
  });
});
