import { describe, expect, test } from "bun:test";
import { learnedSpeed, noteWait, whisperShare, type NoteFacts } from "../../../../src/core/voice/note-wait.ts";

const started: NoteFacts = { startedAtMs: 1_000, audioSeconds: 10, msPerAudioSecond: 2_000, whisperShare: null };

describe("noteWait (#1303)", () => {
  test("knows nothing while the note waits for another note", () => {
    expect(noteWait({ ...started, startedAtMs: null }, 5_000)).toEqual({ share: null, leftMs: null });
  });

  test("knows nothing before Eva has the speed of this computer", () => {
    expect(noteWait({ ...started, msPerAudioSecond: null }, 5_000)).toEqual({ share: null, leftMs: null });
  });

  test("knows nothing before the length of the note", () => {
    expect(noteWait({ ...started, audioSeconds: null }, 5_000)).toEqual({ share: null, leftMs: null });
  });

  test("estimates from the length of the note and the speed of this computer", () => {
    // 10 s of audio at 2 s each: 20 s in all, 5 s gone.
    expect(noteWait(started, 6_000)).toEqual({ share: 0.25, leftMs: 15_000 });
  });

  test("follows whisper's own progress when it is ahead of the estimate", () => {
    expect(noteWait({ ...started, whisperShare: 0.5 }, 6_000)).toEqual({ share: 0.5, leftMs: 5_000 });
  });

  test("keeps the estimate when whisper's progress is behind it", () => {
    expect(noteWait({ ...started, whisperShare: 0.1 }, 6_000)).toEqual({ share: 0.25, leftMs: 15_000 });
  });

  test("uses whisper's progress alone before Eva has the speed", () => {
    expect(noteWait({ ...started, msPerAudioSecond: null, whisperShare: 0.5 }, 6_000)).toEqual({
      share: 0.5,
      leftMs: 5_000,
    });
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

describe("learnedSpeed", () => {
  test("takes the first note as it is", () => {
    expect(learnedSpeed(null, 30_000, 10)).toBe(3_000);
  });

  test("moves half way to each new note, so one slow note does not ruin the estimate", () => {
    expect(learnedSpeed(1_000, 30_000, 10)).toBe(2_000);
  });

  test("learns nothing from a note with no length", () => {
    expect(learnedSpeed(1_000, 30_000, 0)).toBe(1_000);
    expect(learnedSpeed(null, 30_000, 0)).toBeNull();
  });
});
