import { describe, expect, test } from "bun:test";
import {
  AlbumGatherer,
  parseText,
  replyContextOf,
  TopicQueue,
  withContext,
} from "../../../../src/frontends/telegram/telegram-incoming.ts";

const known = ["stop", "help", "start"];
const chat = { id: 1 };

describe("parseText", () => {
  test("reads a known command in any case, with the words after it", () => {
    expect(parseText("/Stop now please", known, "eva_bot")).toEqual({
      kind: "command",
      name: "stop",
      rest: ["now", "please"],
      after: "now please",
    });
  });

  test("compares the bot name in any case, and ignores a command for another bot", () => {
    expect(parseText("/stop@EVA_bot", known, "eva_bot")).toMatchObject({ kind: "command", name: "stop" });
    expect(parseText("/stop@other_bot", known, "eva_bot")).toEqual({ kind: "other_bot" });
    expect(parseText("/stop@other_bot", known, null)).toMatchObject({ kind: "command", name: "stop" });
  });

  test("keeps an unknown command as typed, and gives any other text to Eva", () => {
    expect(parseText("/Frob it", known, null)).toEqual({ kind: "unknown", word: "/Frob" });
    expect(parseText("/etc/hosts has a typo", known, null)).toEqual({ kind: "message" });
    expect(parseText("/", known, null)).toEqual({ kind: "message" });
    expect(parseText("hello /stop", known, null)).toEqual({ kind: "message" });
  });
});

describe("replyContextOf", () => {
  test("is empty for a plain message", () => {
    expect(replyContextOf({ chat, text: "hi" })).toBe("");
    expect(withContext("", "hi")).toBe("hi");
  });

  test("quotes each line of the replied caption", () => {
    const context = replyContextOf({ chat, text: "ok", reply_to_message: { message_id: 3, caption: "one\ntwo" } });
    expect(context).toBe("[The person replies to this message]\n> one\n> two");
    expect(withContext(context, "ok")).toBe(`${context}\n\nok`);
  });

  test("gives nothing for a reply to a message with no text", () => {
    expect(replyContextOf({ chat, text: "ok", reply_to_message: { message_id: 3 } })).toBe("");
  });

  test("ignores the reply that Telegram adds to each message of a topic", () => {
    const context = replyContextOf({
      chat,
      text: "ok",
      message_thread_id: 9,
      is_topic_message: true,
      reply_to_message: { message_id: 9, text: "New chat" },
    });
    expect(context).toBe("");
  });

  test("cuts a long quote by code point, never inside a surrogate pair", () => {
    const long = "😀".repeat(600);
    const context = replyContextOf({ chat, text: "ok", reply_to_message: { message_id: 3, text: long } });
    const quoted = context.split("\n")[1]?.slice(2) ?? "";
    expect(Array.from(quoted)).toHaveLength(501);
    expect(quoted.endsWith("😀…")).toBe(true);
  });
});

describe("AlbumGatherer", () => {
  test("gives the whole album to its first part once the parts stop", async () => {
    const waits: (() => void)[] = [];
    const albums = new AlbumGatherer<string>(
      () =>
        new Promise((resolve) => {
          waits.push(resolve);
        }),
      100,
    );
    const whole = albums.add("a", "one");
    expect(albums.add("a", "two")).toBeNull();
    waits.shift()?.();
    await Bun.sleep(0);
    // A part came during the wait, so the gatherer waits once more.
    expect(albums.add("a", "three")).toBeNull();
    waits.shift()?.();
    await Bun.sleep(0);
    waits.shift()?.();
    expect(await whole).toEqual(["one", "two", "three"]);
    // A later album with the same key starts again.
    expect(albums.add("a", "four")).not.toBeNull();
  });
});

describe("TopicQueue", () => {
  test("runs the work of one topic in order, and a failure never blocks the next work", async () => {
    const queue = new TopicQueue();
    const done: string[] = [];
    const failures: unknown[] = [];
    const failed = (error: unknown): Promise<void> => {
      failures.push(error);
      return Promise.resolve();
    };
    expect(queue.isIdle("k")).toBe(true);
    void queue.add(
      "k",
      async () => {
        await Bun.sleep(20);
        done.push("slow");
      },
      failed,
    );
    void queue.add("k", () => Promise.reject(new Error("broken")), failed);
    expect(queue.isIdle("k")).toBe(false);
    await queue.add(
      "k",
      () => {
        done.push("fast");
        return Promise.resolve();
      },
      () => Promise.reject(new Error("never")),
    );
    expect(done).toEqual(["slow", "fast"]);
    expect(failures).toHaveLength(1);
    expect(queue.isIdle("k")).toBe(true);
  });
});
