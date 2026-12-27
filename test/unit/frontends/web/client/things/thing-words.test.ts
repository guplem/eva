import { describe, expect, test } from "bun:test";
import type { ThingCard } from "../../../../../../src/core/things/thing-requests.ts";
import {
  durationWords,
  finishWords,
  firstWords,
  frequencyWords,
  importanceWords,
  momentWords,
  newestFirst,
  whenWords,
  windowWords,
} from "../../../../../../src/frontends/web/client/things/thing-words.ts";

const base = {
  importance: "desirable",
  durationMinMinutes: 30,
  durationMaxMinutes: 90,
  startDate: null,
  finishDate: null,
  weeklySchedule: [],
  repetitions: 1,
  repetitionsUnit: "total",
  wait: 0,
  waitUnit: "day",
  deleted: false,
  completion: "notStarted",
} as unknown as ThingCard;
const thing = (fields: Partial<ThingCard>): ThingCard => ({ ...base, ...fields });

describe("the words of a Thing on its page (#1570)", () => {
  test("the duration is a span, one length, or a limit", () => {
    expect(durationWords(base)).toBe("30 min to 1 h 30 min");
    expect(durationWords(thing({ durationMaxMinutes: 30 }))).toBe("30 min");
    expect(durationWords(thing({ durationMinMinutes: 0, durationMaxMinutes: 5 }))).toBe("Up to 5 min");
  });

  test("the importance is a level, and a number between levels shows with its level", () => {
    expect(importanceWords(base)).toBe("Desirable");
    expect(importanceWords(thing({ importance: 0.6 }))).toBe("Mandatory (0.6)");
  });

  test("how often: once, a count, a rhythm or no limit, and the wait after each time", () => {
    expect(frequencyWords(base)).toBe("Once");
    // One time in total never comes back, so its wait says nothing.
    expect(frequencyWords(thing({ wait: 2 }))).toBe("Once");
    expect(frequencyWords(thing({ repetitions: 4 }))).toBe("4 times in total");
    expect(frequencyWords(thing({ repetitionsUnit: "week" }))).toBe("Once each week");
    expect(frequencyWords(thing({ repetitions: 3, repetitionsUnit: "month", wait: 1, waitUnit: "week" }))).toBe(
      "3 times each month, with a wait of 1 week after each time",
    );
    expect(frequencyWords(thing({ repetitionsUnit: "anyTime" }))).toBe("As often as you like");
    expect(frequencyWords(thing({ repetitionsUnit: "anyTime", wait: 22, waitUnit: "hour" }))).toBe(
      "As often as you like, with a wait of 22 hours after each time",
    );
  });

  test("a window names its days in short words, and its hours on the person's clock", () => {
    expect(windowWords("mon,tue,wed,thu,fri 09:00-17:00", null)).toBe("Mon to Fri, 09:00 to 17:00");
    expect(windowWords("sat,sun 10:00-12:30", "12h")).toBe("Sat and Sun, 10:00 AM to 12:30 PM");
    expect(windowWords("mon,wed,fri 18:00-20:00", null)).toBe("Mon, Wed and Fri, 18:00 to 20:00");
    expect(windowWords("mon,tue,wed,sat 18:00-20:00", null)).toBe("Mon to Wed and Sat, 18:00 to 20:00");
    expect(windowWords("mon,tue,wed,thu,fri,sat,sun 07:00-08:00", null)).toBe("Every day, 07:00 to 08:00");
    expect(windowWords(" 09:00-17:00", null)).toBe("No day, 09:00 to 17:00");
  });

  test("a date shows the wall clock of the person, whatever the zone of the browser", () => {
    expect(momentWords("2099-06-30T18:30:00+09:00", null)).toBe("30 Jun 2099, 18:30");
  });

  test("when: at any time with no start and no hours, else the start and each window", () => {
    expect(whenWords(base, null)).toEqual(["At any time"]);
    expect(whenWords(thing({ startDate: "2099-01-02T09:00:00Z" }), null)).toEqual(["From 2 Jan 2099, 09:00"]);
    expect(
      whenWords(
        thing({ startDate: "2099-01-02T09:00:00Z", weeklySchedule: ["sat 10:00-12:00", "sun 16:00-18:00"] }),
        null,
      ),
    ).toEqual(["From 2 Jan 2099, 09:00", "Sat, 10:00 to 12:00", "Sun, 16:00 to 18:00"]);
  });

  test("the finish says the days left in the person's zone, and says when it is late", () => {
    const now = new Date("2026-12-20T23:30:00Z");
    const due = thing({ finishDate: "2026-12-22T10:00:00+01:00" });
    expect(finishWords(due, { now, zone: "UTC", clock: null })).toEqual({
      label: "Finish by",
      date: "22 Dec 2026, 10:00",
      left: "2 days left",
      late: false,
    });
    // It is already the next day in Madrid.
    expect(finishWords(due, { now, zone: "Europe/Madrid", clock: null })?.left).toBe("1 day left");
    const past = thing({ finishDate: "2026-12-19T10:00:00+01:00" });
    expect(finishWords(past, { now, zone: "UTC", clock: null })).toMatchObject({ left: "1 day late", late: true });
    expect(finishWords(base, { now, zone: "UTC", clock: null })).toBeNull();
  });

  test("the finish of a Thing with a rhythm is the end of its repetitions, not a deadline", () => {
    const daily = thing({ finishDate: "2099-06-30T10:00:00Z", repetitionsUnit: "day" });
    const on = (day: string): unknown => finishWords(daily, { now: new Date(day), zone: "UTC", clock: null });
    expect(on("2099-06-28T08:00:00Z")).toMatchObject({ label: "Repeats until", left: "2 days left", late: false });
    expect(on("2099-06-30T08:00:00Z")).toMatchObject({ left: "Ends today", late: false });
    expect(on("2099-07-02T08:00:00Z")).toMatchObject({ left: "Ended", late: false });
  });

  test("a Thing to do first says its state, the choice of the form, and when it is gone", () => {
    const first = {
      thingId: "a",
      name: "A",
      path: "A.thing.md",
      completionCriteria: "temporallyFinished",
      completed: false,
    };
    expect(firstWords(first).text).toBe("Not done yet");
    expect(firstWords({ ...first, completed: true }).text).toBe("Done");
    expect(firstWords({ ...first, completionCriteria: "fullyFinished" }).text).toBe("Not done for good yet");
    expect(firstWords({ ...first, path: null, completed: true })).toEqual({ text: "No longer exists", tone: "idle" });
  });

  test("the newest completion comes first, whatever the order of the file", () => {
    expect(newestFirst(["2026-12-01T10:00:00Z", "2026-01-01T10:00:00Z", "2026-12-02T10:00:00Z"])).toEqual([
      "2026-12-02T10:00:00Z",
      "2026-12-01T10:00:00Z",
      "2026-01-01T10:00:00Z",
    ]);
  });

  test("the finish of a done or a deleted Thing counts no days", () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const finishDate = "2026-12-19T10:00:00+01:00";
    for (const closed of [thing({ finishDate, deleted: true }), thing({ finishDate, completion: "fullyFinished" })])
      expect(finishWords(closed, { now, zone: "UTC", clock: null })).toMatchObject({ left: null, late: false });
  });
});
