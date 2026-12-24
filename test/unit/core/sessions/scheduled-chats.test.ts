import { beforeEach, describe, expect, test } from "bun:test";
import { ScheduledChats } from "../../../../src/core/sessions/scheduled-chats.ts";
import type { SessionRecord } from "../../../../src/core/sessions/session-store.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";

let calls: string[];
let logs: string[];
let broken: boolean;
let modelAlias: string;
let turns: { answerText: string; toolCount: number; taskCount: number }[];

beforeEach(() => {
  calls = [];
  logs = [];
  broken = false;
  modelAlias = "haiku";
  turns = [
    { answerText: "one", toolCount: 0, taskCount: 0 },
    { answerText: "two", toolCount: 0, taskCount: 0 },
  ];
});

function make(): ScheduledChats {
  const chat = (): SessionRecord =>
    ({
      id: "s1",
      mode: "assistant",
      modelAlias,
      turns,
    }) as unknown as SessionRecord;
  const change = (call: string): SessionRecord => {
    calls.push(call);
    if (broken) throw new Error("The chat is gone.");
    return chat();
  };
  return new ScheduledChats({
    sessions: {
      get: chat,
      sendWithResult: (id, text, origin) => {
        calls.push(`send ${id} ${text} ${origin}`);
        return Promise.resolve(null);
      },
      setModel: (id, model) => change(`model ${id} ${model}`),
      setEffort: (id, effort) => change(`effort ${id} ${effort}`),
      delete: (id) => {
        change(`delete ${id}`);
        return [id];
      },
    },
    createAssistant: (input) => change(`create ${JSON.stringify(input)}`),
    chatDefaults: () => ({ model: "opus", effort: "high" }),
    notifications: {
      holdRun: (id) => calls.push(`hold ${id}`),
      endRun: (id, deliver) => calls.push(`end ${id} ${String(deliver)}`),
    },
    logger: { log: (level, message) => logs.push(`${level} ${message}`) },
  });
}

const message = (origin: "api" | "schedule" | "eva", sessionId = "s1"): SessionEvent => ({
  kind: "message_received",
  sessionId,
  seq: 1,
  at: "2026-10-17T10:00:00Z",
  text: "hi",
  origin,
});

describe("ScheduledChats", () => {
  test("a run gets a fresh chat, and its push waits before the message goes", async () => {
    const chats = make();
    expect(chats.createChat("Briefing", undefined)).toBe("s1");
    chats.createChat("Briefing", "haiku");
    expect(await chats.send("s1", "Do it")).toBeNull();
    expect(calls).toEqual([
      'create {"source":"schedule","title":"Briefing"}',
      'create {"source":"schedule","model":"haiku","title":"Briefing"}',
      "hold s1",
      "send s1 Do it schedule",
    ]);
    expect(chats.answerOf("s1")).toEqual({ text: "one\n\ntwo", personWrote: false, worked: true });
  });

  test("a run worked when it wrote text, used a tool or started a task (#1551)", () => {
    const nothing = { answerText: " ", toolCount: 0, taskCount: 0 };
    const workedWith = (...all: typeof turns): boolean => {
      turns = all;
      return make().answerOf("s1").worked;
    };
    expect(workedWith()).toBe(false);
    expect(workedWith(nothing, nothing)).toBe(false);
    expect(workedWith(nothing, { ...nothing, answerText: "Half" })).toBe(true);
    expect(workedWith({ ...nothing, toolCount: 1 }, nothing)).toBe(true);
    expect(workedWith({ ...nothing, taskCount: 1 })).toBe(true);
  });

  test("only a message of the person during the run counts", async () => {
    const chats = make();
    chats.noteMessage(message("api"));
    await chats.send("s1", "Do it");
    chats.noteMessage(message("schedule"));
    chats.noteMessage(message("eva"));
    chats.noteMessage(message("api", "other"));
    expect(chats.answerOf("s1").personWrote).toBe(false);
    chats.noteMessage(message("api"));
    expect(chats.answerOf("s1").personWrote).toBe(true);
    chats.endRun("s1", true);
    expect(chats.answerOf("s1").personWrote).toBe(false);
  });

  test("the chat of a run that tells something gets the model of a new chat", () => {
    make().endRun("s1", true);
    expect(calls).toEqual(["end s1 true", "model s1 opus", "effort s1 high"]);
    modelAlias = "opus";
    calls = [];
    make().endRun("s1", true);
    expect(calls).toEqual(["end s1 true", "effort s1 high"]);
  });

  test("a quiet run leaves no chat", () => {
    make().endRun("s1", false);
    expect(calls).toEqual(["end s1 false", "delete s1"]);
  });

  test("a chat that refuses the change only logs", () => {
    broken = true;
    make().endRun("s1", true);
    make().endRun("s1", false);
    expect(logs).toEqual([
      "warn Eva could not give a scheduled chat the default model.",
      "warn Eva could not delete the chat of a quiet scheduled run.",
    ]);
  });
});
