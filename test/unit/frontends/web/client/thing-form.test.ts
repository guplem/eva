import { describe, expect, test } from "bun:test";
import type { ThingCard } from "../../../../../src/core/things/thing-requests.ts";
import {
  blockText,
  draftOf,
  durationChoiceOf,
  durationChoices,
  formOf,
  stateOf,
  windowOf,
  windowText,
} from "../../../../../src/frontends/web/client/thing-form.ts";

const card: ThingCard = {
  id: "id-1",
  path: "Projects/2026-01-01-1000-example-app/Paint.thing.md",
  folder: "Projects/2026-01-01-1000-example-app",
  name: "Paint",
  description: null,
  importance: "mandatory",
  durationMin: "5m",
  durationMax: "30m",
  durationMinMinutes: 5,
  durationMaxMinutes: 30,
  state: "ready",
  blockReason: null,
  completion: "notStarted",
  deleted: false,
  active: false,
  needs: [],
  dependencies: [],
  startDate: "2026-12-21T09:00:00+01:00",
  finishDate: null,
  weeklySchedule: ["mon,tue 09:00-17:00"],
  repetitions: 1,
  repetitionsUnit: "total",
  wait: 0,
  waitUnit: "day",
  completionDates: [],
  lastRejection: null,
  nextExecutionDate: null,
  unmetNeeds: [],
};

describe("the form of a Thing", () => {
  test("an untouched draft asks for no change", () => {
    expect(formOf(card, draftOf(card))).toEqual({});
  });

  test("shows each date as a wall-clock time in the person's zone", () => {
    expect(draftOf(card).startDate).toBe("2026-12-21T09:00");
    expect(draftOf(card).finishDate).toBe("");
  });

  test("asks only for the fields that changed, and clears an empty date", () => {
    const draft = { ...draftOf(card), name: "Paint the door", startDate: "", repetitions: "3", needs: ["At home"] };
    expect(formOf(card, draft)).toEqual({
      name: "Paint the door",
      startDate: null,
      repetitions: 3,
      needs: ["At home"],
    });
  });

  test("an empty description clears it", () => {
    expect(formOf({ ...card, description: "old" }, { ...draftOf(card), description: "" })).toEqual({
      description: null,
    });
  });

  test("a text that is no whole number goes to the core, which gives the reason", () => {
    expect(formOf(card, { ...draftOf(card), wait: "soon" })).toEqual({ wait: Number.NaN });
  });
});

describe("the duration choices of the original", () => {
  test("pick the choice of the expected duration", () => {
    expect(durationChoiceOf(5, 30)?.label).toBe("Under 30 min");
    expect(durationChoiceOf(0, 5)?.label).toBe("Under 5 min");
    expect(durationChoiceOf(90, 240)?.label).toBe("Under 4 h");
  });

  test("give the minimum and the maximum of each choice", () => {
    expect(durationChoices.map((choice) => [choice.min, choice.max])).toEqual([
      ["0m", "5m"],
      ["5m", "30m"],
      ["30m", "1h 30m"],
      ["1h 30m", "4h"],
    ]);
  });
});

describe("a window of the weekly schedule", () => {
  test("reads and writes the text of the core", () => {
    expect(windowOf("mon,tue 09:00-17:00")).toEqual({ days: ["mon", "tue"], start: "09:00", end: "17:00" });
    expect(windowText({ days: ["sat", "mon"], start: "08:00", end: "09:30" })).toBe("mon,sat 08:00-09:30");
  });
});

describe("the state of a Thing", () => {
  test("says done, done for now, deleted and blocked in words", () => {
    expect(stateOf(card).label).toBe("Ready");
    expect(stateOf({ ...card, completion: "fullyFinished" }).label).toBe("Done");
    expect(stateOf({ ...card, completion: "temporarilyFinished", state: "blocked" }).label).toBe("Done for now");
    expect(stateOf({ ...card, deleted: true }).label).toBe("Deleted");
    expect(stateOf({ ...card, state: "blocked", blockReason: "schedule" }).label).toBe("Waiting");
  });

  test("names the unfinished dependency that blocks it", () => {
    const blocked: ThingCard = {
      ...card,
      state: "blocked",
      blockReason: "dependency",
      dependencies: [
        { thingId: "a", name: "Buy paint", path: null, completionCriteria: "temporallyFinished", completed: false },
        { thingId: "b", name: "Sand", path: null, completionCriteria: "temporallyFinished", completed: true },
      ],
    };
    expect(blockText(blocked)).toBe("It waits for “Buy paint” to be done.");
  });

  test("names the Need that is not met now", () => {
    expect(blockText({ ...card, needs: ["No rain"], unmetNeeds: ["No rain"] })).toBe(
      "It needs “No rain”, which is not met now.",
    );
  });

  test("gives no reason for a ready Thing", () => {
    expect(blockText(card)).toBeNull();
  });
});
