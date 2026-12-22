import { expect, test } from "bun:test";
import { addUsage, contextOf, contextWindowOf } from "../../../../src/engines/pi/pi-messages.ts";

test("addUsage adds each count, and a message with no usage adds nothing", () => {
  const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1 };
  addUsage(usage, { usage: { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 } });
  addUsage(usage, {});
  expect(usage).toEqual({ inputTokens: 11, outputTokens: 21, cacheReadTokens: 31, cacheWriteTokens: 41 });
});

test("contextOf leaves out the output, and is null when the provider reports no usage", () => {
  expect(contextOf({ usage: { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 } })).toBe(80);
  expect(contextOf({ usage: { output: 20 } })).toBeNull();
  expect(contextOf({})).toBeNull();
});

test("contextWindowOf reads only a whole, positive window", () => {
  expect(contextWindowOf({ model: { contextWindow: 200_000 } })).toBe(200_000);
  for (const state of [undefined, {}, { model: { contextWindow: 0 } }, { model: { contextWindow: "200000" } }])
    expect(contextWindowOf(state)).toBeNull();
});
