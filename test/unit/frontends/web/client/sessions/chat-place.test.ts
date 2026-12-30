import { describe, expect, test } from "bun:test";
import {
  messageScroll,
  modeAfterScroll,
  type MessagePlace,
} from "../../../../../../src/frontends/web/client/sessions/chat-place.ts";

describe("messageScroll", () => {
  const place = (top: number, height: number): MessagePlace => ({
    top,
    bottom: top + height,
    padding: 20,
    gap: 16,
    visible: 600,
  });

  test("shows the message at the top of the view, with the message before it just out of sight", () => {
    expect(messageScroll(place(1_000, 60))).toBe(984);
  });

  test("does not move for the first message of a chat", () => {
    expect(messageScroll(place(20, 60))).toBe(0);
  });

  test("shows the end of a tall message, so the answer below it starts in view", () => {
    expect(messageScroll(place(1_000, 900))).toBe(1_660);
    expect(messageScroll(place(20, 900))).toBe(680);
  });
});

describe("modeAfterScroll", () => {
  const place = (top: number): { top: number; height: number; visible: number } => ({
    top,
    height: 2_000,
    visible: 500,
  });
  const before = (top: number): { top: number; height: number } => ({ top, height: 2_000 });

  test("a scroll that leaves the message at its place holds it, also at the end of the view", () => {
    expect(modeAfterScroll("message", before(990), place(1_000), 1_001)).toBe("message");
    expect(modeAfterScroll("free", before(1_200), place(1_500), 1_500)).toBe("message");
  });

  test("a scroll away from the message, up or down, stops the hold", () => {
    expect(modeAfterScroll("message", before(1_000), place(900), 1_000)).toBe("free");
    expect(modeAfterScroll("message", before(1_000), place(1_400), 1_000)).toBe("free");
  });

  test("a scroll to the end of a long answer follows it, until the person scrolls up", () => {
    expect(modeAfterScroll("free", before(1_400), place(1_500), 1_000)).toBe("end");
    // The answer grew between the scroll and its event.
    expect(modeAfterScroll("message", before(1_000), place(1_460), 1_000)).toBe("end");
    expect(modeAfterScroll("end", { top: 1_480, height: 1_980 }, place(1_480), 1_000)).toBe("end");
    expect(modeAfterScroll("end", before(1_500), place(1_450), 1_000)).toBe("free");
  });
});
