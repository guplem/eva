import { describe, expect, test } from "bun:test";
import {
  expectedTime,
  noteWait,
  whisperShare,
  withPastNote,
  type NoteFacts,
  type PastNote,
} from "../../../../src/core/voice/note-wait.ts";

const started: NoteFacts = { startedAtMs: 1_000, expectedMs: 20_000, whisperShare: null, whisperAtMs: null };

describe("noteWait (#1303)", () => {
  test("knows nothing while the note waits for another note", () => {
    expect(noteWait({ ...started, startedAtMs: null }, 5_000)).toEqual({ share: null, leftMs: null });
  });

  test("knows nothing with no estimate and no progress of whisper", () => {
    expect(noteWait({ ...started, expectedMs: null }, 5_000)).toEqual({ share: null, leftMs: null });
  });

  test("follows the estimate", () => {
    // 20 s in all, 5 s gone.
    expect(noteWait(started, 6_000)).toEqual({ share: 0.25, leftMs: 15_000 });
  });

  test("follows whisper's own progress when it is ahead of the estimate", () => {
    // Whisper told 50% after 5 s, so 5 s were left then.
    expect(noteWait({ ...started, whisperShare: 0.5, whisperAtMs: 6_000 }, 6_000)).toEqual({
      share: 0.5,
      leftMs: 5_000,
    });
  });

  test("moves on at whisper's pace while its share stays the same", () => {
    const facts = { ...started, expectedMs: null, whisperShare: 0.5, whisperAtMs: 6_000 };
    expect(noteWait(facts, 8_000)).toEqual({ share: 0.7, leftMs: 3_000 });
    expect(noteWait(facts, 20_000)).toEqual({ share: 0.95, leftMs: 0 });
  });

  test("keeps the estimate for the bar when whisper's progress is behind it", () => {
    expect(noteWait({ ...started, whisperShare: 0.1, whisperAtMs: 3_000 }, 6_000).share).toBe(0.25);
  });

  test("never makes the time left go up when the estimate passes whisper's share", () => {
    const facts: NoteFacts = { startedAtMs: 0, expectedMs: 30_000, whisperShare: 0.5, whisperAtMs: 12_000 };
    const times = [12_000, 14_900, 15_000, 20_000].map((now) => noteWait(facts, now).leftMs ?? 0);
    expect(times).toEqual([12_000, 9_100, 9_000, 4_000]);
  });

  test("trusts whisper's pace when the estimate ran out but whisper says much is left", () => {
    // Whisper told 30% after 9 s, so about 21 s were left then.
    const facts: NoteFacts = { startedAtMs: 0, expectedMs: 10_000, whisperShare: 0.3, whisperAtMs: 9_000 };
    expect(noteWait(facts, 11_000)).toEqual({ share: 11 / 30, leftMs: 19_000 });
  });

  test("never shows a full bar before the text arrives", () => {
    expect(noteWait(started, 60_000)).toEqual({ share: 0.95, leftMs: 0 });
  });

  test("tells no time left at the first moment", () => {
    expect(noteWait(started, 1_000)).toEqual({ share: 0, leftMs: null });
  });
});

describe("whisperShare", () => {
  test("reads the progress line of whisper-cli", () => {
    expect(whisperShare("whisper_print_progress_callback: progress =  40%")).toBe(0.4);
    expect(whisperShare("progress = 100%")).toBe(1);
  });

  test("ignores another line", () => {
    expect(whisperShare("whisper_init_from_file: loading model")).toBeNull();
  });
});

describe("expectedTime", () => {
  test("knows nothing before the first note", () => {
    expect(expectedTime([], 10)).toBeNull();
  });

  test("uses the average speed while the notes have one length", () => {
    expect(expectedTime([{ seconds: 10, tookMs: 30_000 }], 20)).toBe(60_000);
  });

  test("finds the fixed time and the time for each second, so short and long notes both fit", () => {
    // 3 s to start, then 300 ms for each second of audio.
    const past: PastNote[] = [
      { seconds: 3, tookMs: 3_900 },
      { seconds: 60, tookMs: 21_000 },
    ];
    expect(expectedTime(past, 3)).toBeCloseTo(3_900);
    expect(expectedTime(past, 30)).toBeCloseTo(12_000);
  });

  test("uses the average speed when odd notes give a line that goes down", () => {
    const past: PastNote[] = [
      { seconds: 5, tookMs: 20_000 },
      { seconds: 10, tookMs: 10_000 },
    ];
    expect(expectedTime(past, 10)).toBeCloseTo(20_000);
  });
});

describe("withPastNote", () => {
  test("adds the note, and keeps the last ten", () => {
    const past = Array.from({ length: 10 }, (_, index) => ({ seconds: index + 1, tookMs: 1_000 }));
    const kept = withPastNote(past, { seconds: 99, tookMs: 2_000 });
    expect(kept).toHaveLength(10);
    expect(kept[0]?.seconds).toBe(2);
    expect(kept.at(-1)).toEqual({ seconds: 99, tookMs: 2_000 });
  });

  test("learns nothing from a note with no length, or when the clock went back", () => {
    expect(withPastNote([], { seconds: 0, tookMs: 5_000 })).toEqual([]);
    expect(withPastNote([], { seconds: 10, tookMs: -5_000 })).toEqual([]);
  });
});
