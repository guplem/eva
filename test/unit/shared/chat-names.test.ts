import { describe, expect, test } from "bun:test";
import {
  chatNameSettingsFrom,
  defaultChatNameSettings,
  defaultChatTitle,
  firstLineTitle,
  namesAfterTurn,
  turnsToRead,
  type ChatNameSettings,
} from "../../../src/shared/chat-names.ts";

const settings = (change: Partial<ChatNameSettings> = {}): ChatNameSettings => ({
  ...defaultChatNameSettings,
  ...change,
});

describe("chatNameSettingsFrom", () => {
  test("keeps each good value", () => {
    const saved = {
      enabled: false,
      model: "sonnet",
      everyTurns: 5,
      lastTurns: 2,
      samplePercent: 50,
      sampleMax: 8,
      includeFirst: false,
      readEarlierNames: false,
    } as const;
    expect(chatNameSettingsFrom(saved)).toEqual(saved);
  });

  test("gives the default of each bad or missing value", () => {
    expect(
      chatNameSettingsFrom({
        enabled: "yes",
        model: "gpt",
        everyTurns: -1,
        lastTurns: 1.5,
        samplePercent: 101,
        sampleMax: "many",
        includeFirst: 1,
        readEarlierNames: null,
      }),
    ).toEqual(defaultChatNameSettings);
    expect(chatNameSettingsFrom("names")).toEqual(defaultChatNameSettings);
  });

  test("keeps the unknown keys of a newer Eva, so a save here does not drop them", () => {
    expect(chatNameSettingsFrom({ style: "short" })).toMatchObject({ ...defaultChatNameSettings, style: "short" });
  });

  test("keeps the null of a vault that chose nothing yet", () => {
    expect(chatNameSettingsFrom({ enabled: null }).enabled).toBeNull();
  });
});

describe("namesAfterTurn", () => {
  test("names after the first turn and after each multiple of N", () => {
    const named = [1, 2, 9, 10, 11, 20, 21].filter((turn) => namesAfterTurn(turn, settings()));
    expect(named).toEqual([1, 10, 20]);
  });

  test("names only after the first turn when N is 0", () => {
    const named = [1, 2, 10, 20].filter((turn) => namesAfterTurn(turn, settings({ everyTurns: 0 })));
    expect(named).toEqual([1]);
  });

  test("never names before a turn", () => {
    expect(namesAfterTurn(0, settings())).toBe(false);
  });
});

describe("turnsToRead", () => {
  test("reads every turn of a short chat", () => {
    expect(turnsToRead(3, settings())).toEqual([0, 1, 2]);
  });

  test("reads the first turn, a spread sample and the last turns", () => {
    // 30 turns: the first, the last 3, and 30% of the 26 others, at most 15: 8 turns.
    const read = turnsToRead(30, settings());
    expect(read.slice(0, 1)).toEqual([0]);
    expect(read.slice(-3)).toEqual([27, 28, 29]);
    expect(read).toHaveLength(1 + 8 + 3);
    expect(new Set(read).size).toBe(read.length);
  });

  test("spreads the sample over the whole chat", () => {
    const sample = turnsToRead(100, settings({ lastTurns: 0, includeFirst: false, samplePercent: 10 }));
    expect(sample).toHaveLength(10);
    const gaps = sample.slice(1).map((turn, index) => turn - (sample[index] ?? 0));
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
  });

  test("keeps the sample under its maximum", () => {
    const read = turnsToRead(200, settings({ lastTurns: 0, includeFirst: false, samplePercent: 100, sampleMax: 15 }));
    expect(read).toHaveLength(15);
  });

  test("reads only the last turns with no sample", () => {
    expect(turnsToRead(20, settings({ samplePercent: 0, includeFirst: false, lastTurns: 2 }))).toEqual([18, 19]);
  });

  test("reads only the first turn when nothing else is on", () => {
    expect(turnsToRead(20, settings({ samplePercent: 0, lastTurns: 0 }))).toEqual([0]);
  });

  test("reads at least the last turn when every part is off", () => {
    expect(turnsToRead(20, settings({ samplePercent: 0, lastTurns: 0, includeFirst: false }))).toEqual([19]);
  });

  test("reads nothing before a turn", () => {
    expect(turnsToRead(0, settings())).toEqual([]);
  });
});

describe("firstLineTitle", () => {
  test("names a chat by its first line", () => {
    expect(firstLineTitle("Plan the trip\nand more")).toBe("Plan the trip");
  });

  test("a message with only a sent file keeps the default title, not the note (#1302)", () => {
    expect(firstLineTitle("[The person sent a file, saved as .eva/scratch/received/a-1.jpg]")).toBe(defaultChatTitle);
  });
});
