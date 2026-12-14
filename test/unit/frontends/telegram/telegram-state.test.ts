import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadBotState,
  moveChat,
  saveBotState,
  type BotState,
} from "../../../../src/frontends/telegram/telegram-state.ts";

let folder: string;
let path: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-tg-state-"));
  path = join(folder, "telegram.json");
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

test("a state file with null or wrong parts loads with empty parts, and keeps the offset", () => {
  writeFileSync(path, JSON.stringify({ offset: 7, topics: null, scheduleTopics: [1], vaultNewsMessageId: "x" }));
  expect(loadBotState(path)).toEqual({ offset: 7, topics: {}, scheduleTopics: {}, botSetup: {} });
});

test("a state file with no offset starts over", () => {
  writeFileSync(path, JSON.stringify({ topics: {} }));
  expect(loadBotState(path)).toEqual({ offset: 0, topics: {}, scheduleTopics: {}, botSetup: {} });
});

test("a good state file loads as saved", () => {
  const state = {
    offset: 3,
    topics: { "1:main": { sessionId: "s1", openedByEva: false, renamed: false } },
    scheduleTopics: { daily: 5 },
    botSetup: { "1": ["topics"] },
  };
  saveBotState(path, state);
  expect(loadBotState(path)).toEqual(state);
});

test("a move of the chat gives its topics the new chat id, and leaves other chats alone", () => {
  const state: BotState = {
    offset: 3,
    topics: {
      "-100:main": { sessionId: "s1", openedByEva: false, renamed: false },
      "-100:12": { sessionId: "s2", openedByEva: true, renamed: true },
      "42:main": { sessionId: "s3", openedByEva: false, renamed: false },
    },
    scheduleTopics: {},
  };
  expect(moveChat(state, -100, -1009)).toBe(true);
  expect(Object.keys(state.topics).sort()).toEqual(["-1009:12", "-1009:main", "42:main"]);
  expect(state.topics["-1009:12"]?.sessionId).toBe("s2");
  expect(moveChat(state, -100, -1009)).toBe(false);
});

test("a move of the paired chat moves the chat of the schedule topics too", () => {
  const state: BotState = { offset: 3, chatId: -100, topics: {}, scheduleTopics: { daily: 5 } };
  expect(moveChat(state, -100, -1009)).toBe(true);
  expect(state.chatId).toBe(-1009);
  saveBotState(path, state);
  expect(loadBotState(path).chatId).toBe(-1009);
});
