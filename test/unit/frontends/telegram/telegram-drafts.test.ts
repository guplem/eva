import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import {
  previewOf,
  TelegramDrafts,
  type TelegramDraftsOptions,
} from "../../../../src/frontends/telegram/telegram-drafts.ts";
import { parseTelegramHtml, FakeTelegram } from "../../../support/fake-telegram.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";

// The live preview of an answer (#1383): one draft call per second and chat, apart from the messages.
const owner = 4242;
let telegram: FakeTelegram;
let now: number;
/** The waits of the draft loops. A test ends them with `tick`, so time moves only when it says. */
let waits: (() => void)[];
let fellBack: string[];

function createDrafts(extra: Partial<TelegramDraftsOptions> = {}): TelegramDrafts {
  return new TelegramDrafts({
    api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
    clock: { now: () => new Date(now) },
    sleep: () =>
      new Promise<void>((resolve) => {
        waits.push(resolve);
      }),
    enabled: () => true,
    fallBack: (sessionId) => fellBack.push(sessionId),
    ...extra,
  });
}

/** Moves the clock, then ends every wait, as one interval of the loops. */
async function tick(ms = 1_000): Promise<void> {
  now += ms;
  await quiet();
  for (const resolve of waits.splice(0)) resolve();
  await quiet();
}

/** Lets each started call reach the fake and come back. */
async function quiet(): Promise<void> {
  for (let round = 0; round < 20; round += 1) await Bun.sleep(2);
}

function delta(sessionId: string, text: string, startsBlock = false): SessionEvent {
  return {
    kind: "text_delta",
    sessionId,
    text,
    ...(startsBlock ? { startsBlock: true } : {}),
  } as unknown as SessionEvent;
}

function tool(sessionId: string): SessionEvent {
  return {
    kind: "tool_started",
    sessionId,
    toolUseId: "t1",
    name: "Bash",
    category: "other",
    summary: "ls",
  } as unknown as SessionEvent;
}

const texts = (): string[] => telegram.drafts().map((call) => String(call.params["text"]));

beforeEach(() => {
  telegram = new FakeTelegram();
  now = Date.parse("2026-12-14T10:00:00Z");
  waits = [];
  fellBack = [];
});
afterEach(() => {
  telegram.stop();
});

describe("the preview", () => {
  test("a turn starts with an empty draft, which Telegram shows as Thinking, with a Stop button", async () => {
    const drafts = createDrafts();
    expect(drafts.start("s1", owner, null)).toBe(true);
    await quiet();
    expect(telegram.drafts()).toHaveLength(1);
    const params = telegram.drafts()[0]?.params ?? {};
    expect(params["text"]).toBe("");
    expect(params["parse_mode"]).toBeUndefined();
    expect(params["can_stop"]).toBe(true);
    expect(params["keep_on_stop"]).toBe(false);
    expect(params["draft_id"]).not.toBe(0);
    drafts.stop();
  });

  test("the pieces of a second go in one call: one call per second", async () => {
    const drafts = createDrafts();
    drafts.start("s1", owner, null);
    await quiet();
    drafts.observe(delta("s1", "Hello", true));
    drafts.observe(delta("s1", " **world**"));
    drafts.observe(delta("s1", ", and more."));
    await quiet();
    expect(telegram.drafts()).toHaveLength(1);
    await tick();
    expect(telegram.drafts()).toHaveLength(2);
    expect(texts()[1]).toBe("Hello <b>world</b>, and more.");
    expect(telegram.drafts()[1]?.params["parse_mode"]).toBe("HTML");
    drafts.stop();
  });

  test("a half-written code fence and table still give HTML that Telegram takes", async () => {
    const drafts = createDrafts();
    drafts.start("s1", owner, null);
    await quiet();
    drafts.observe(delta("s1", "Look:\n```ts\nconst a = 1 < 2 && b;\n| a | b |\n|---", true));
    await tick();
    const last = texts().at(-1) ?? "";
    expect(parseTelegramHtml(last).ok).toBe(true);
    expect(last).toContain("<pre>");
    expect(telegram.drafts().at(-1)?.result).toBe(true);
    drafts.stop();
  });

  test("a long answer shows its end within 4096 characters", async () => {
    const drafts = createDrafts();
    drafts.start("s1", owner, null);
    await quiet();
    const lines = Array.from({ length: 900 }, (_, index) => `line ${String(index)}`);
    drafts.observe(delta("s1", lines.join("\n"), true));
    await tick();
    const shown = texts().at(-1) ?? "";
    expect(telegram.drafts().at(-1)?.result).toBe(true);
    expect(shown.length).toBeLessThanOrEqual(4096);
    expect(shown.endsWith("line 899")).toBe(true);
  });

  test("a tool call brings Thinking back, in a new draft", async () => {
    const drafts = createDrafts();
    drafts.start("s1", owner, null);
    await quiet();
    drafts.observe(delta("s1", "First block", true));
    await tick();
    const firstId = telegram.drafts().at(-1)?.params["draft_id"];
    drafts.observe(tool("s1"));
    await tick();
    expect(texts().at(-1)).toBe("");
    expect(telegram.drafts().at(-1)?.params["draft_id"]).not.toBe(firstId);
    drafts.stop();
  });

  test("a marker line still being written stays out of the preview", () => {
    expect(previewOf("Here it is.\n[[attach: Notes/a", false).text).toBe("Here it is.");
    expect(previewOf("Here it is.\n[[attach: Notes/a.md]]", false).text).toBe("Here it is.");
    expect(previewOf("   ", false)).toEqual({ text: "" });
  });

  test("plain text shows the last 4096 characters, never half an emoji", () => {
    const text = `${"a".repeat(10)}${"😀".repeat(3_000)}`;
    const shown = previewOf(text, true).text;
    expect(shown.length).toBeLessThanOrEqual(4096);
    expect(shown.isWellFormed()).toBe(true);
    expect(previewOf("x", true)).toEqual({ text: "x" });
  });

  test("with no change, the draft comes again before it expires", async () => {
    const drafts = createDrafts({ refreshMs: 4_000 });
    drafts.start("s1", owner, null);
    await quiet();
    await tick(1_000);
    await tick(1_000);
    expect(telegram.drafts()).toHaveLength(1);
    await tick(2_000);
    expect(telegram.drafts()).toHaveLength(2);
    drafts.stop();
  });

  test("two topics of one chat take turns, so the chat still gets one call per second", async () => {
    telegram.openTopic(owner, 1);
    telegram.openTopic(owner, 2);
    const drafts = createDrafts();
    drafts.start("a", owner, 1);
    drafts.start("b", owner, 2);
    await quiet();
    expect(telegram.drafts()).toHaveLength(1);
    await tick();
    expect(telegram.drafts()).toHaveLength(2);
    drafts.observe(delta("a", "from a", true));
    drafts.observe(delta("b", "from b", true));
    await tick();
    await tick();
    expect(telegram.drafts()).toHaveLength(4);
    expect(texts().slice(-2).sort()).toEqual(["from a", "from b"]);
    expect(telegram.drafts().map((call) => call.params["message_thread_id"])).toEqual([1, 2, 1, 2]);
    drafts.stop();
  });
});

describe("where the preview does not show", () => {
  test("a group, and the setting, keep typing", () => {
    expect(createDrafts().start("s1", -100123, null)).toBe(false);
    expect(createDrafts({ enabled: () => false }).start("s1", owner, null)).toBe(false);
  });

  test("a refused draft turns the preview off for the chat, and the turn shows typing at once", async () => {
    telegram.failNext("sendMessageDraft", 403, "Forbidden: method is not available");
    const drafts = createDrafts();
    drafts.start("s1", owner, null);
    await quiet();
    expect(fellBack).toEqual(["s1"]);
    await tick();
    expect(telegram.drafts()).toHaveLength(1);
    expect(drafts.start("s2", owner, null)).toBe(false);
    drafts.stop();
  });

  test("a 429 skips the draft and waits what Telegram asks", async () => {
    telegram.failNext("sendMessageDraft", 429, "Too Many Requests: retry after 5", 1, 5);
    const drafts = createDrafts({ refreshMs: 1_000 });
    drafts.start("s1", owner, null);
    await quiet();
    await tick(1_000);
    await tick(1_000);
    expect(telegram.drafts()).toHaveLength(1);
    await tick(3_000);
    expect(telegram.drafts()).toHaveLength(2);
    expect(fellBack).toEqual([]);
    drafts.stop();
  });

  test("refused HTML goes again as plain text", async () => {
    const drafts = createDrafts();
    drafts.start("s1", owner, null);
    await quiet();
    telegram.failNext("sendMessageDraft", 400, "Bad Request: can't parse entities: odd");
    drafts.observe(delta("s1", "**bold**", true));
    await tick();
    await tick();
    expect(telegram.drafts().at(-1)?.params["parse_mode"]).toBeUndefined();
    expect(texts().at(-1)).toBe("**bold**");
    expect(fellBack).toEqual([]);
    drafts.stop();
  });

  test("a network error skips the draft and keeps the preview", async () => {
    const logs: string[] = [];
    const drafts = createDrafts({ logger: { log: (_level, message) => logs.push(message) } });
    telegram.failNext5xx("sendMessageDraft", 2);
    drafts.start("s1", owner, null);
    await quiet();
    drafts.observe(delta("s1", "x", true));
    await tick();
    await tick();
    expect(logs).toHaveLength(1);
    expect(fellBack).toEqual([]);
    expect(texts().at(-1)).toBe("x");
    drafts.stop();
  });

  test("a waiting request stops the preview until the answer", async () => {
    const drafts = createDrafts({ refreshMs: 1_000 });
    drafts.start("s1", owner, null);
    await quiet();
    drafts.pause("s1");
    await tick(5_000);
    expect(telegram.drafts()).toHaveLength(1);
    drafts.start("s1", owner, null);
    await tick();
    expect(telegram.drafts()).toHaveLength(2);
    drafts.stop();
  });

  test("no draft after the turn ended, and a message can wait for a call that still runs", async () => {
    const drafts = createDrafts({ refreshMs: 1_000 });
    drafts.start("s1", owner, null);
    const running = drafts.settled("s1");
    drafts.end("s1");
    await running;
    await quiet();
    const count = telegram.drafts().length;
    await tick(5_000);
    expect(telegram.drafts()).toHaveLength(count);
    await drafts.settled("s1");
    drafts.observe(delta("s1", "late", true));
    drafts.sent("s1", "m1");
    drafts.pause("s1");
    await tick();
    expect(telegram.drafts()).toHaveLength(count);
  });

  test("after a stop, no draft starts", () => {
    const drafts = createDrafts();
    drafts.stop();
    expect(drafts.start("s1", owner, null)).toBe(false);
  });
});

describe("the Stop button", () => {
  test("a tap names the turn and topic of its draft, in its chat only, whatever thread Telegram reports", async () => {
    telegram.openTopic(owner, 9);
    const drafts = createDrafts();
    drafts.start("s1", owner, 9);
    await quiet();
    const draftId = Number(telegram.drafts()[0]?.params["draft_id"]);
    expect(drafts.sessionOfStop(owner, draftId)).toEqual({ sessionId: "s1", topicId: 9 });
    expect(drafts.sessionOfStop(owner + 1, draftId)).toBeNull();
    expect(drafts.sessionOfStop(owner, draftId + 1000)).toBeNull();
    drafts.end("s1");
    expect(drafts.sessionOfStop(owner, draftId)).toBeNull();
  });
});

function finished(sessionId: string, messageId: string): SessionEvent {
  return { kind: "text", sessionId, text: "done", messageId } as unknown as SessionEvent;
}

describe("after a sent block", () => {
  test("the preview stays away until the next piece or tool, so a quiet end leaves no Thinking", async () => {
    const drafts = createDrafts({ refreshMs: 1_000 });
    drafts.start("s1", owner, null);
    await quiet();
    drafts.observe(delta("s1", "First", true));
    drafts.observe(finished("s1", "m1"));
    await tick();
    drafts.sent("s1", "m1");
    const count = telegram.drafts().length;
    await tick(5_000);
    await tick(5_000);
    expect(telegram.drafts()).toHaveLength(count);
    drafts.observe(tool("s1"));
    await tick();
    expect(texts().slice(count)).toEqual([""]);
    drafts.stop();
  });

  test("a block sent after the next block started keeps the next block in the preview", async () => {
    const drafts = createDrafts({ refreshMs: 1_000 });
    drafts.start("s1", owner, null);
    await quiet();
    drafts.observe(delta("s1", "First", true));
    drafts.observe(finished("s1", "m1"));
    drafts.observe(delta("s1", "Second", true));
    await tick();
    drafts.sent("s1", "m1");
    await tick(2_000);
    expect(texts().at(-1)).toBe("Second");
    expect(telegram.drafts().length).toBeGreaterThan(2);
    drafts.stop();
  });
});

describe("refusals of one draft", () => {
  test("a gone topic ends only that draft, and the chat keeps its preview", async () => {
    telegram.openTopic(owner, 5);
    const drafts = createDrafts();
    drafts.start("s1", owner, 6);
    await quiet();
    expect(fellBack).toEqual(["s1"]);
    expect(drafts.start("s2", owner, 5)).toBe(true);
    await tick();
    expect(telegram.drafts().at(-1)?.result).toBe(true);
    drafts.stop();
  });

  test("a refusal that arrives after its draft ended changes nothing", async () => {
    telegram.failNext("sendMessageDraft", 400, "Bad Request: method not available");
    const drafts = createDrafts();
    drafts.start("s1", owner, null);
    drafts.end("s1");
    await quiet();
    expect(fellBack).toEqual([]);
    expect(drafts.start("s2", owner, null)).toBe(true);
    drafts.stop();
  });

  test("each chat logs its refusal once, and a network failure has its own log", async () => {
    const logs: string[] = [];
    const drafts = createDrafts({ logger: { log: (_level, message) => logs.push(message) } });
    telegram.failNext5xx("sendMessageDraft", 1);
    drafts.start("s1", owner, null);
    await quiet();
    expect(logs).toEqual(["A live preview call failed."]);
    telegram.failNext("sendMessageDraft", 404, "Not Found");
    await tick(5_000);
    expect(logs).toHaveLength(2);
    expect(fellBack).toEqual(["s1"]);
    telegram.failNext("sendMessageDraft", 404, "Not Found");
    drafts.start("s2", owner + 1, null);
    await quiet();
    expect(logs).toHaveLength(3);
    drafts.stop();
  });
});
