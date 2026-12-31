import { describe, expect, test } from "bun:test";
import type { ThingFileState, ThingFileStates } from "../../../../../../src/core/things/thing-states.ts";
import { markOf, ThingMarks } from "../../../../../../src/frontends/web/client/things/thing-marks.ts";

const path = "Life/Things/Paint.thing.md";
const ready: ThingFileState = {
  path,
  state: "ready",
  blockReason: null,
  completion: "notStarted",
  deleted: false,
  unmetNeeds: [],
  off: false,
};

describe("markOf (#1590)", () => {
  test("each state has its own word and its own sign", () => {
    const marks = [
      markOf(ready),
      markOf({ ...ready, state: "blocked", blockReason: "schedule" }),
      markOf({ ...ready, state: "blocked", blockReason: "dependency" }),
      markOf({ ...ready, completion: "temporarilyFinished" }),
      markOf({ ...ready, completion: "fullyFinished" }),
      markOf({ ...ready, deleted: true }),
      markOf({ ...ready, off: true }),
      markOf("broken"),
    ];
    expect(marks.map((mark) => mark.words)).toEqual([
      "Thing: Ready",
      "Thing: Waiting",
      "Thing: Blocked",
      "Thing: Done for now",
      "Thing: Done",
      "Thing: Deleted",
      "Thing: Off",
      "Thing: Eva cannot read it",
    ]);
    expect(new Set(marks.map((mark) => mark.sign)).size).toBe(marks.length);
  });

  test("a deleted Thing of Eva shows Deleted, also when it was off", () => {
    expect(markOf({ ...ready, off: true, deleted: true }).words).toBe("Thing: Deleted");
  });

  test("a file whose state Eva does not know says only that it is a Thing", () => {
    expect(markOf(null)).toEqual({ words: "Thing", sign: null, tone: "unknown" });
  });
});

/** The marks with reads that the test answers by hand. */
interface FakeReads {
  readonly marks: ThingMarks;
  readonly waiting: { readonly give: (states: ThingFileStates) => void; readonly fail: () => void }[];
  readonly minutes: (number | null)[];
}

function fakeReads(): FakeReads {
  const waiting: FakeReads["waiting"] = [];
  const minutes: (number | null)[] = [];
  const marks = new ThingMarks(
    () =>
      new Promise((resolve, reject) => {
        waiting.push({ give: resolve, fail: () => reject(new Error("offline")) });
      }),
    (left) => minutes.push(left),
  );
  return { marks, waiting, minutes };
}

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const answer = (things: readonly ThingFileState[], broken: readonly string[] = []): ThingFileStates => ({
  things,
  broken,
  sessionMinutesLeft: 12,
});

describe("ThingMarks", () => {
  test("the marks that show together share one read, and each hears of it", async () => {
    const { marks, waiting, minutes } = fakeReads();
    let heard = 0;
    marks.subscribe(() => heard++);
    marks.subscribe(() => heard++);
    expect(marks.of(path)).toBeNull();
    await settled();
    expect(waiting).toHaveLength(1);
    waiting[0]?.give(answer([ready], ["Life/Things/Bad.thing.md"]));
    await settled();
    expect(heard).toBe(2);
    expect(marks.of(path)).toEqual(ready);
    expect(marks.of("Life/Things/Bad.thing.md")).toBe("broken");
    expect(minutes).toEqual([12]);
  });

  test("a path in another Unicode form finds its state", async () => {
    const { marks, waiting } = fakeReads();
    marks.subscribe(() => undefined);
    await settled();
    waiting[0]?.give(answer([{ ...ready, path: "Life/Caf\u0065\u0301.thing.md" }]));
    await settled();
    expect(marks.of("Life/Caf\u00e9.thing.md")).not.toBeNull();
  });

  test("a change during a read starts one more read, so the marks show the newest state", async () => {
    const { marks, waiting } = fakeReads();
    marks.subscribe(() => undefined);
    await settled();
    marks.refresh();
    marks.refresh();
    await settled();
    expect(waiting).toHaveLength(1);
    waiting[0]?.give(answer([ready]));
    await settled();
    expect(waiting).toHaveLength(2);
    waiting[1]?.give(answer([{ ...ready, completion: "fullyFinished" }]));
    await settled();
    expect(marks.of(path)).toMatchObject({ completion: "fullyFinished" });
    expect(waiting).toHaveLength(2);
  });

  test("with no mark on the page, nothing reads", async () => {
    const { marks, waiting } = fakeReads();
    marks.subscribe(() => undefined)();
    marks.refresh();
    await settled();
    expect(waiting).toHaveLength(0);
  });

  test("a failed read keeps the states, and the next change reads again", async () => {
    const { marks, waiting } = fakeReads();
    marks.subscribe(() => undefined);
    await settled();
    waiting[0]?.give(answer([ready]));
    await settled();
    marks.refresh();
    await settled();
    waiting[1]?.fail();
    await settled();
    expect(marks.of(path)).toEqual(ready);
    marks.refresh();
    await settled();
    expect(waiting).toHaveLength(3);
  });
});
