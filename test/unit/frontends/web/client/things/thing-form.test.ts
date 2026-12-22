import { describe, expect, test } from "bun:test";
import type { ThingCard } from "../../../../../../src/core/things/thing-requests.ts";
import {
  blockText,
  daysLeftWords,
  draftOf,
  durationChoiceOf,
  durationChoices,
  evaWorkModelChoices,
  formOf,
  isThingFile,
  promptHint,
  stateOf,
  windowOf,
  windowText,
} from "../../../../../../src/frontends/web/client/things/thing-form.ts";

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
  sessionMinutesLeft: null,
  unmetNeeds: [],
  evaWork: null,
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

describe("the fields of Eva's work (#1417)", () => {
  const evaThing: ThingCard = {
    ...card,
    path: ".eva/Things/Morning.thing.md",
    evaWork: { model: "haiku", enabled: true, text: "Drink water.", file: null, standard: null, standardEdited: false },
  };

  test("a stored text with a trailing newline is no change", () => {
    const stored = {
      ...evaThing,
      evaWork: {
        model: "haiku",
        enabled: true,
        text: "Drink water.\n",
        file: null,
        standard: null,
        standardEdited: false,
      },
    };
    expect(formOf(stored, draftOf(stored))).toEqual({});
    expect(formOf(stored, { ...draftOf(stored), text: "Drink water.\n" })).toEqual({});
  });

  test("a Thing of the person has empty fields, and asks for no change of them", () => {
    expect(draftOf(card)).toMatchObject({ model: "", text: "", file: "" });
    expect(formOf(card, draftOf(card))).toEqual({});
  });

  test("shows the model, the fixed message and the file of a Thing of Eva", () => {
    expect(draftOf(evaThing)).toMatchObject({ model: "haiku", text: "Drink water.", file: "" });
    expect(formOf(evaThing, draftOf(evaThing))).toEqual({});
  });

  test("asks for each field that changed, and an empty field removes its key", () => {
    const draft = { ...draftOf(evaThing), model: "", text: "  ", file: " Notes/Plan.md " };
    expect(formOf(evaThing, draft)).toEqual({ model: null, text: null, file: "Notes/Plan.md" });
    expect(formOf(evaThing, { ...draftOf(evaThing), model: "opus" })).toEqual({ model: "opus" });
  });

  test("offers the default model first, then each tier by its name", () => {
    expect(evaWorkModelChoices).toEqual([
      { value: "", label: "Default" },
      { value: "opus", label: "Smart" },
      { value: "sonnet", label: "Balanced" },
      { value: "haiku", label: "Fast" },
    ]);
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
    expect(stateOf({ ...card, state: "blocked", blockReason: "time" }).label).toBe("Blocked");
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

describe("each reason of the engine in words", () => {
  const blocked = (reason: ThingCard["blockReason"], extra: Partial<ThingCard> = {}): string | null =>
    blockText({ ...card, state: "blocked", blockReason: reason, ...extra });

  test("names the start, the schedule, the time, the wait and a rejection", () => {
    expect(blocked("startDate")).toBe("It starts on 2026-12-21 09:00.");
    expect(blocked("schedule")).toBe("Its weekly schedule does not include now.");
    expect(blocked("time")).toBe("It takes longer than the time left.");
    expect(blocked("time", { durationMinMinutes: 120, sessionMinutesLeft: 20 })).toBe(
      "It does not fit in the session: it needs 2 h, and 20 min are left.",
    );
    expect(blocked("nextExecution")).toBe("It was done a short time ago.");
    expect(blocked("nextExecution", { nextExecutionDate: "2026-12-22T09:00:00+01:00" })).toBe(
      "It was done a short time ago. It comes back on 2026-12-22 09:00.",
    );
    expect(blocked("recentRejection")).toBe("It was rejected a short time ago. It comes back later.");
    expect(blocked("deletion")).toBe("It is deleted.");
  });

  test("says nothing more for a Thing that is done or deleted", () => {
    expect(blocked("completion", { completion: "fullyFinished" })).toBeNull();
    expect(blocked("deletion", { deleted: true })).toBeNull();
  });

  test("lists several open dependencies and several Needs", () => {
    const dependency = { path: null, completionCriteria: "fullyFinished", completed: false } as const;
    expect(
      blocked("dependency", {
        dependencies: [
          { ...dependency, thingId: "a", name: "Buy paint" },
          { ...dependency, thingId: "b", name: null },
        ],
      }),
    ).toBe("It waits for these Things to be done: “Buy paint”, “b”.");
    expect(blockText({ ...card, unmetNeeds: ["Dry", "Daylight"] })).toBe(
      "It needs “Dry”, “Daylight”, which are not met now.",
    );
  });

  test("keeps the criteria of a dependency in the draft", () => {
    const dependency = { thingId: "a", name: "A", path: null, completed: false } as const;
    expect(
      draftOf({ ...card, dependencies: [{ ...dependency, completionCriteria: "fullyFinished" }] }).dependencies,
    ).toEqual([{ thingId: "a", completionCriteria: "fullyFinished" }]);
  });

  test("tells the file of a Thing by its name", () => {
    expect(isThingFile("Projects/x/Paint.thing.md")).toBe(true);
    expect(isThingFile("Projects/x/Paint.THING.MD")).toBe(true);
    expect(isThingFile("Projects/x/Paint.md")).toBe(false);
  });
});

describe("promptHint", () => {
  const work = { model: null, enabled: true, text: null, file: null, standard: null, standardEdited: false };

  test("says that the standard prompt runs as shown, and that an update asks before it changes an edit (#1442)", () => {
    const hint = promptHint({ ...work, standard: "morning-briefing" });
    expect(hint).toContain("Eva's standard prompt");
    expect(hint).toContain("asks before she changes your text");
    expect(hint).not.toContain("adds to it");
  });

  test("says that the person's own version of a standard prompt runs (#1442)", () => {
    const hint = promptHint({ ...work, standard: "morning-briefing", standardEdited: true });
    expect(hint).toContain("Your own version");
    expect(hint).toContain("asks before she changes your text");
  });

  test("keeps the plain hint for a Thing of Eva with no standard prompt", () => {
    expect(promptHint(work)).toBe(
      "At each run, Eva answers it in a new chat. Leave it empty to only send the message and the file.",
    );
  });
});

describe("daysLeftWords (#1440)", () => {
  test("says the days left to the finish, today, or how late the Thing is", () => {
    expect([26_490, 729, 5, 1, 0, -1, -3].map(daysLeftWords)).toEqual([
      "72 years left",
      "729 days left",
      "5 days left",
      "1 day left",
      "Finish today",
      "1 day late",
      "3 days late",
    ]);
  });
});
