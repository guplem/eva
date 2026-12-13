import { describe, expect, test } from "bun:test";
import {
  createDictationLog,
  logFileName,
  logSummary,
  logText,
} from "../../../../../src/frontends/web/client/dictation-log.ts";

function clock(): { now: () => number; move: (ms: number) => void } {
  let at = 1_000;
  return {
    now: () => at,
    move: (ms) => {
      at += ms;
    },
  };
}

describe("dictation log", () => {
  test("each line gets the next number and the time since the log began", () => {
    const time = clock();
    const log = createDictationLog(time.now);
    log.add("load", { ms: 5 });
    time.move(250);
    log.add("model-call", { wallMs: 80 });
    expect(log.lines()).toEqual([
      { seq: 1, atMs: 0, kind: "load", data: { ms: 5 } },
      { seq: 2, atMs: 250, kind: "model-call", data: { wallMs: 80 } },
    ]);
    expect(log.count()).toBe(2);
  });

  test("a full log drops its oldest lines and says how many, so a long test cannot fill the memory", () => {
    const log = createDictationLog(clock().now, 2);
    log.add("a", {});
    log.add("b", {});
    log.add("c", {});
    expect(log.lines().map((line) => line.kind)).toEqual(["b", "c"]);
    expect(log.dropped()).toBe(1);
    expect(log.lines()[1]?.seq).toBe(3);
    log.add("d", {});
    expect(log.dropped()).toBe(2);
  });

  test("a full log still tells the card of each new line: its count stays, but its version moves", () => {
    const log = createDictationLog(clock().now, 1);
    log.add("a", {});
    const before = { count: log.count(), version: log.version() };
    log.add("b", {});
    expect(log.count()).toBe(before.count);
    expect(log.version()).not.toBe(before.version);
  });

  test("a limit below one line keeps one line", () => {
    const log = createDictationLog(clock().now, 0);
    log.add("a", {});
    log.add("b", {});
    expect(log.lines().map((line) => line.kind)).toEqual(["b"]);
  });

  test("a cleared log forgets the dropped lines, and goes on with the next number", () => {
    const log = createDictationLog(clock().now, 1);
    log.add("a", {});
    log.add("b", {});
    log.clear();
    log.add("c", {});
    expect(log.dropped()).toBe(0);
    expect(log.lines()[0]?.seq).toBe(3);
  });

  test("a listener hears each change, until it leaves", () => {
    const log = createDictationLog(clock().now);
    let heard = 0;
    const leave = log.listen(() => {
      heard += 1;
    });
    log.add("a", {});
    log.clear();
    leave();
    log.add("b", {});
    expect(heard).toBe(2);
    expect(log.lines().map((line) => line.kind)).toEqual(["b"]);
  });

  test("the summary gives the middle and the worst time of the model calls, and the worst stop of the page", () => {
    const log = createDictationLog(clock().now);
    for (const wallMs of [300, 100, 900]) log.add("model-call", { wallMs, audioS: 2 });
    log.add("page-stop", { ms: 420 });
    log.add("page-stop", { ms: 120 });
    log.add("text", { latencyMs: 10 });
    expect(logSummary(log.lines())).toEqual({ modelCalls: 3, middleCallMs: 300, worstCallMs: 900, worstStopMs: 420 });
  });

  test("with an even count of calls, the middle is the upper one of the two", () => {
    const log = createDictationLog(clock().now);
    for (const wallMs of [100, 200, 300, 400]) log.add("model-call", { wallMs });
    expect(logSummary(log.lines()).middleCallMs).toBe(300);
  });

  test("the summary of an empty log has no times", () => {
    expect(logSummary([])).toEqual({ modelCalls: 0, middleCallMs: null, worstCallMs: null, worstStopMs: null });
  });

  test("the file holds the facts of the device, the dropped count and every line", () => {
    const log = createDictationLog(clock().now);
    log.add("load", { ms: 5 });
    const file = JSON.parse(logText(log, { browser: "Example 1.0" })) as Record<string, unknown>;
    expect(file).toEqual({
      experiment: "eva-dictation",
      facts: { browser: "Example 1.0" },
      dropped: 0,
      lines: [{ seq: 1, atMs: 0, kind: "load", data: { ms: 5 } }],
    });
  });

  test("the file name holds the date and the time, with no character that a phone refuses", () => {
    expect(logFileName(new Date("2026-12-13T19:07:05Z"), "json")).toBe("eva-dictation-log-2026-12-13T19-07-05Z.json");
    expect(logFileName(new Date("2026-12-13T19:07:05Z"), "txt")).toBe("eva-dictation-log-2026-12-13T19-07-05Z.txt");
  });
});
