import { describe, expect, test } from "bun:test";
import { PendingFiles } from "../../../../../../src/frontends/web/client/composer/pending-files.ts";

const file = (name: string): File => new File(["x"], name);

describe("PendingFiles (#1300)", () => {
  test("a message box takes the files that wait for it, once", () => {
    const pending = new PendingFiles();
    pending.offer("new-chat", [file("a.jpg"), file("b.pdf")]);
    expect(pending.take("other")).toEqual([]);
    expect(pending.take("new-chat").map((each) => each.name)).toEqual(["a.jpg", "b.pdf"]);
    expect(pending.take("new-chat")).toEqual([]);
  });

  test("tells an open box of new files, and stops after the box leaves", () => {
    const pending = new PendingFiles();
    let told = 0;
    const stop = pending.subscribe("new-chat", () => (told += 1));
    pending.offer("new-chat", [file("a.jpg")]);
    pending.offer("other", [file("b.jpg")]);
    stop();
    pending.offer("new-chat", [file("c.jpg")]);
    expect(told).toBe(1);
    expect(pending.take("new-chat").map((each) => each.name)).toEqual(["a.jpg", "c.jpg"]);
  });

  test("an offer of no file tells nobody", () => {
    const pending = new PendingFiles();
    let told = 0;
    pending.subscribe("new-chat", () => (told += 1));
    pending.offer("new-chat", []);
    expect(told).toBe(0);
  });

  test("an uploaded file of an edited message waits as it is, with its note (#1341)", () => {
    const pending = new PendingFiles();
    const uploaded = { name: "a.png", note: "[The person sent a file, saved as Scratch/a.png]" };
    pending.offer("chat-1", [uploaded, file("b.jpg")]);
    const [first, second] = pending.take("chat-1");
    expect(first).toBe(uploaded);
    expect(second).toBeInstanceOf(File);
  });
});
