import { describe, expect, test } from "bun:test";
import type { SessionCard } from "../../../../../../src/core/things/session-requests.ts";
import type { ThingCard } from "../../../../../../src/core/things/thing-requests.ts";
import {
  activeWords,
  clockOf,
  folderName,
  heldBackWords,
  importanceOfChoice,
  metOf,
  minimumChoiceOf,
  minutesLeft,
  noActiveWords,
  thingFacts,
  unmetOf,
} from "../../../../../../src/frontends/web/client/things/thing-session.ts";
import { minutesWords } from "../../../../../../src/frontends/web/client/things/thing-form.ts";

const thing: ThingCard = {
  id: "id-1",
  path: "Projects/2026-01-01-1000-example-app/Paint.thing.md",
  folder: "Projects/2026-01-01-1000-example-app",
  name: "Paint",
  description: null,
  importance: "critical",
  durationMin: "5m",
  durationMax: "30m",
  durationMinMinutes: 5,
  durationMaxMinutes: 30,
  state: "ready",
  blockReason: null,
  completion: "notStarted",
  deleted: false,
  active: true,
  needs: [],
  dependencies: [],
  startDate: null,
  finishDate: null,
  weeklySchedule: [],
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

const card: SessionCard = {
  zone: "Europe/Madrid",
  running: true,
  remainingMinutes: 90,
  endsAt: "2026-12-20T11:30:00+01:00",
  active: thing,
  activeSince: "2026-12-20T10:00:00+01:00",
  next: { reason: "picked", thing: null, heldBack: [] },
  ready: [],
  readyTotal: 0,
  needs: [
    { name: "At home", sentence: "" },
    { name: "No rain", sentence: "" },
  ],
  unmetNeeds: ["no rain"],
  settings: { avoidedFolders: [], avoidance: "deprioritize", minimumImportance: 0, shortFirst: true },
  folders: [],
  suggestedUntil: "11:30",
  problems: [],
};

describe("the words of the session card", () => {
  test("a span of minutes", () => {
    expect(minutesWords(0)).toBe("0 min");
    expect(minutesWords(45)).toBe("45 min");
    expect(minutesWords(60)).toBe("1 h");
    expect(minutesWords(80)).toBe("1 h 20 min");
  });

  test("the time left counts down from the read", () => {
    expect(minutesLeft(card, 0, 0)).toBe(90);
    expect(minutesLeft(card, 0, 10 * 60_000 + 5)).toBe(80);
    expect(minutesLeft(card, 0, 200 * 60_000)).toBe(0);
  });

  test("the clock time and the active time", () => {
    expect(clockOf("2026-12-20T11:30:00+01:00")).toBe("11:30");
    const start = Date.parse("2026-12-20T10:00:00+01:00");
    expect(activeWords(null, start)).toBe("Active");
    expect(activeWords("2026-12-20T10:00:00+01:00", start + 30_000)).toBe("Active now");
    expect(activeWords("2026-12-20T10:00:00+01:00", start + 12 * 60_000)).toBe("Active for 12 min");
  });

  test("the facts of a Thing name its folder, importance and duration", () => {
    expect(folderName("Projects/2026-01-01-1000-example-app")).toBe("example-app");
    expect(folderName("Life/Cases/2026-05-15-phone-repair")).toBe("phone-repair");
    expect(folderName("Life/Things")).toBe("Things");
    expect(thingFacts(thing)).toEqual(["example-app", "Critical", "Under 30 min"]);
    expect(thingFacts({ ...thing, importance: 0.4 })).toEqual(["example-app", "Under 30 min"]);
  });

  test("why no Thing is active", () => {
    expect(noActiveWords({ ...card, running: false })).toBe("No session runs now.");
    expect(noActiveWords({ ...card, active: null })).toBe("No Thing is active. Ask for one.");
    const nothing = { ...card, active: null, next: { reason: "nothingToDo" as const, thing: null, heldBack: [] } };
    expect(noActiveWords(nothing)).toContain("Nothing can be done now.");
    const heldBack = {
      ...nothing,
      next: { ...nothing.next, heldBack: [{ name: "Walk", path: "Life/Things/Walk.thing.md" }] },
    };
    expect(noActiveWords(heldBack)).toBe(
      "Nothing can be done now. “Walk” waits for a Need that is not met. Mark your Needs again to make it ready.",
    );
  });

  test("many held-back Things show the first three and a count", () => {
    const names = ["A", "B", "C", "D", "E"].map((name) => ({ name, path: `Life/Things/${name}.thing.md` }));
    const words = heldBackWords({ ...card, next: { reason: "nothingToDo", thing: null, heldBack: names } });
    expect(words).toBe(
      "“A”, “B”, “C” and 2 more wait for a Need that is not met. Mark your Needs again to make them ready.",
    );
    expect(heldBackWords(card)).toBe("");
  });

  test("the met and the unmet Needs", () => {
    expect(metOf(card)).toEqual(["At home"]);
    expect(unmetOf(card, ["At home"])).toEqual(["No rain"]);
  });

  test("the minimum importance maps to a level and back", () => {
    expect(minimumChoiceOf(0)).toBe("negligible");
    expect(minimumChoiceOf(0.5)).toBe("desirable");
    expect(minimumChoiceOf(2 / 3)).toBe("mandatory");
    expect(minimumChoiceOf(1)).toBe("critical");
    expect(importanceOfChoice("critical")).toBe(1);
  });
});
