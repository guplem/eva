import { beforeEach, describe, expect, test } from "bun:test";
import {
  forgetSizes,
  handoffMs,
  morphFrames,
  noteSize,
  sizeChanged,
  takeSize,
} from "../../../../../../src/frontends/web/client/sessions/bubble-morph.ts";

describe("sizeChanged", () => {
  test("sees a bubble that grows or shrinks in either direction", () => {
    expect(sizeChanged({ width: 120, height: 40 }, { width: 300, height: 40 })).toBe(true);
    expect(sizeChanged({ width: 300, height: 120 }, { width: 300, height: 80 })).toBe(true);
  });

  test("ignores a change smaller than a pixel, so a rounding difference plays no morph", () => {
    expect(sizeChanged({ width: 300, height: 80 }, { width: 300.4, height: 79.6 })).toBe(false);
  });
});

describe("morphFrames", () => {
  test("goes from the old size to the new size, and clips the content that does not fit yet", () => {
    expect(morphFrames({ width: 120, height: 40 }, { width: 300.5, height: 96 })).toEqual([
      { width: "120px", height: "40px", overflow: "clip" },
      { width: "300.5px", height: "96px", overflow: "clip" },
    ]);
  });
});

describe("the size of a running answer", () => {
  beforeEach(forgetSizes);

  test("goes to its stored copy in the same moment, so the stored bubble grows from where the running one was", () => {
    noteSize("answer:chat-1", { width: 200, height: 90 }, 1000);
    expect(takeSize("answer:chat-1", 1000)).toEqual({ width: 200, height: 90 });
  });

  test("goes nowhere later, so a chat that opens again shows its stored answer at once", () => {
    noteSize("answer:chat-1", { width: 200, height: 90 }, 1000);
    expect(takeSize("answer:chat-1", 1000 + handoffMs + 1)).toBeUndefined();
  });

  test("goes once, so a later bubble of the chat shows at once", () => {
    noteSize("answer:chat-1", { width: 200, height: 90 }, 1000);
    takeSize("answer:chat-1", 1000);
    expect(takeSize("answer:chat-1", 1000)).toBeUndefined();
  });

  test("keeps the newest size of the running answer", () => {
    noteSize("answer:chat-1", { width: 120, height: 40 }, 1000);
    noteSize("answer:chat-1", { width: 200, height: 90 }, 1010);
    expect(takeSize("answer:chat-1", 1010)).toEqual({ width: 200, height: 90 });
  });

  test("keeps each chat apart", () => {
    noteSize("answer:chat-1", { width: 200, height: 90 }, 1000);
    expect(takeSize("answer:chat-2", 1000)).toBeUndefined();
  });

  test("keeps only the newest chats, so the list never grows without end", () => {
    for (let index = 0; index < 30; index += 1)
      noteSize(`answer:chat-${String(index)}`, { width: index, height: 1 }, 1000);
    expect(takeSize("answer:chat-0", 1000)).toBeUndefined();
    expect(takeSize("answer:chat-29", 1000)).toEqual({ width: 29, height: 1 });
  });
});
