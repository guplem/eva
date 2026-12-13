import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadBotState, saveBotState } from "../../../../src/frontends/telegram/telegram-state.ts";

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
  expect(loadBotState(path)).toEqual({ offset: 7, topics: {}, scheduleTopics: {} });
});

test("a state file with no offset starts over", () => {
  writeFileSync(path, JSON.stringify({ topics: {} }));
  expect(loadBotState(path)).toEqual({ offset: 0, topics: {}, scheduleTopics: {} });
});

test("a good state file loads as saved", () => {
  const state = {
    offset: 3,
    topics: { "1:main": { sessionId: "s1", openedByEva: false, renamed: false } },
    scheduleTopics: { daily: 5 },
    vaultNewsMessageId: 9,
  };
  saveBotState(path, state);
  expect(loadBotState(path)).toEqual(state);
});
