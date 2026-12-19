import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { duration } from "../../../../src/core/things/engine/zoned-date.ts";
import {
  checkOutsideNext,
  importOutsideThings,
  type OutsideImportInput,
} from "../../../../src/core/things/outside-import.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";

const zone = "Europe/Madrid";
let vault: string;
let now: Date;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-outside-import-"));
  now = new Date("2026-12-20T09:00:00Z");
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function service(): ThingsService {
  return new ThingsService({ vaultPath: vault, owner: "person", clock: { now: () => now }, timeZone: () => zone });
}

const read = (path: string): string => readFileSync(join(vault, path), "utf-8");

/** One Thing as `things list --json` of the outside program prints it, with the fields of a new one. */
function outsideThing(fields: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "t0",
    groupId: "g1",
    groupName: "Home",
    name: "A Thing",
    description: null,
    importance: 2 / 3,
    importanceLevel: "mandatory",
    durationMinimumMinutes: 0,
    durationMaximumMinutes: 5,
    state: "ready",
    blockReason: null,
    completion: "notStarted",
    deleted: false,
    dependencies: [],
    needs: [],
    startDate: null,
    finishDate: null,
    weeklySchedule: [],
    frequency: { repetitions: 1, repetitionsUnit: "total", wait: 0, waitUnit: "day" },
    completionDates: [],
    lastRejection: null,
    nextExecutionDate: null,
    url: "https://things.example/#/thing/g1/t0",
    ...fields,
  };
}

/** A fake `things list --state all --json`: two groups, a chain of two steps, a deleted Thing. */
const list = {
  things: [
    outsideThing({
      id: "aB3dE5fG7hJ9kL1mN2pQ",
      name: "Water the plants",
      description: "The ones on the balcony.",
      importance: 1,
      importanceLevel: "critical",
      durationMinimumMinutes: 10,
      durationMaximumMinutes: 22.5,
      needs: [{ id: "n1", name: "At home" }],
      weeklySchedule: [{ id: "w1", days: ["mon", "fri"], start: "09:00", end: "13:00" }],
      frequency: { repetitions: 2, repetitionsUnit: "week", wait: 1, waitUnit: "day" },
      completionDates: ["2026-12-18T10:12:00.123Z"],
      lastRejection: "2026-12-19T12:00:00.000Z",
      startDate: "2026-12-01T08:00:00.000Z",
      finishDate: "2027-03-01T00:00:00.000Z",
    }),
    outsideThing({ id: "step1", groupId: "g2", groupName: "Work", name: "Ask for the quote" }),
    outsideThing({
      id: "step2",
      groupId: "g2",
      groupName: "Work",
      name: "Sign the contract",
      dependencies: [
        {
          thingId: "step1",
          groupId: "g2",
          name: "Ask for the quote",
          completionCriteria: "fullyFinished",
          completed: false,
        },
      ],
      needs: [{ id: "n9", name: "at HOME" }],
    }),
    outsideThing({ id: "gone", name: "Old idea", deleted: true }),
    outsideThing({ id: "noName", name: null, description: "Call Ana about the trip\nShe has the dates." }),
  ],
};

function run(input: Partial<OutsideImportInput> = {}): ReturnType<typeof importOutsideThings> {
  return importOutsideThings(service(), { list, folders: { g2: "Work" }, ...input });
}

const thingFiles = (folder: string): string[] =>
  existsSync(join(vault, folder)) ? readdirSync(join(vault, folder)).filter((name) => name.endsWith(".thing.md")) : [];

describe("importOutsideThings", () => {
  test("one file for each Thing that is not deleted, in the confirmed folders, with the source id", () => {
    const result = run();
    expect(result.created.map(({ id }) => id).sort()).toEqual(["aB3dE5fG7hJ9kL1mN2pQ", "noName", "step1", "step2"]);
    expect(result.skipped).toEqual([{ id: "gone", name: "Old idea", reason: "deleted" }]);
    expect(thingFiles("Life/Things").sort()).toEqual(["Call Ana about the trip.thing.md", "Water the plants.thing.md"]);
    expect(thingFiles("Work").sort()).toEqual(["Ask for the quote.thing.md", "Sign the contract.thing.md"]);
    expect(result.groups).toEqual([
      { id: "g1", name: "Home", folder: "Life/Things", create: 2, skip: 1 },
      { id: "g2", name: "Work", folder: "Work", create: 2, skip: 0 },
    ]);
  });

  test("every field that the engine reads stays the same", () => {
    run();
    const things = service();
    const plants = things.get("aB3dE5fG7hJ9kL1mN2pQ").thing;
    expect(plants.name).toBe("Water the plants");
    expect(plants.description).toBe("The ones on the balcony.");
    expect(plants.importance).toBe(1);
    expect(plants.durationMin).toBe(duration({ minutes: 10 }));
    expect(plants.durationMax).toBe(duration({ minutes: 22, seconds: 30 }));
    expect(plants.needs).toEqual(["At home"]);
    expect(plants.weeklySchedule?.list?.map((window) => [window.monday, window.friday, window.tuesday])).toEqual([
      [true, true, false],
    ]);
    expect(plants.weeklySchedule?.list?.[0]?.timeFrame.start.toStringFormatted).toBe("09:00");
    expect([plants.repetitions, plants.repetitionsUnit, plants.wait, plants.waitUnit]).toEqual([2, "week", 1, "day"]);
    expect(plants.completionDates.map((date) => date.toStoredText())).toEqual(["2026-12-18T10:12:00.123Z"]);
    expect(plants.lastRejection?.toStoredText()).toBe("2026-12-19T12:00:00.000Z");
    expect(plants.startDate?.toStoredText()).toBe("2026-12-01T08:00:00.000Z");
    expect(plants.finishDate?.toStoredText()).toBe("2027-03-01T00:00:00.000Z");
    const contract = things.get("step2").thing;
    expect(contract.dependencies.map((dependency) => [dependency.thingId, dependency.completionCriteria])).toEqual([
      ["step1", "fullyFinished"],
    ]);
    // The Needs of each group merge into the personal list by name.
    expect(contract.needs).toEqual(["At home"]);
    expect(things.needs().map((need) => need.name)).toEqual(["At home"]);
    // A Thing with no name takes the first line of its description as its name.
    expect(things.get("noName").thing.name).toBe("Call Ana about the trip");
    expect(read("Life/Things/Call Ana about the trip.thing.md")).toContain("She has the dates.");
  });

  test("a second run creates nothing", () => {
    run();
    const second = run();
    expect(second.created).toEqual([]);
    expect(second.skipped.filter(({ reason }) => reason === "exists").map(({ id }) => id)).toHaveLength(4);
    expect(thingFiles("Life/Things")).toHaveLength(2);
    expect(thingFiles("Work")).toHaveLength(2);
  });

  test("a dry run writes nothing and gives the same plan", () => {
    const result = run({ dryRun: true });
    expect(result.created.map(({ id }) => id)).toHaveLength(4);
    expect(existsSync(join(vault, "Life"))).toBe(false);
    expect(existsSync(join(vault, "Work"))).toBe(false);
  });

  test("a group of the folder option is its id or its name", () => {
    run({ folders: { Home: "Life/Home" } });
    expect(thingFiles("Life/Home")).toHaveLength(2);
    expect(thingFiles("Life/Things")).toHaveLength(2);
  });

  test("a folder option for a group that the list does not have is an error, and nothing is written", () => {
    let code = "no error";
    try {
      run({ folders: { Garden: "Garden" } });
    } catch (error) {
      code = isEvaError(error) ? error.code : String(error);
    }
    expect(code).toBe("thing_invalid");
    expect(existsSync(join(vault, "Life"))).toBe(false);
  });

  test("a list that is not the outside program's JSON is an error", () => {
    let code = "no error";
    try {
      importOutsideThings(service(), { list: { groups: [] }, folders: {} });
    } catch (error) {
      code = isEvaError(error) ? error.code : String(error);
    }
    expect(code).toBe("thing_invalid");
  });

  test("the session, the settings and the active Thing are copied", () => {
    const result = run({
      settings: {
        settings: {
          session: { start: "2026-12-20T08:30:00.000Z", durationMinutes: 90, remainingMinutes: 60 },
          avoidedGroups: [{ id: "g2", name: "Work" }],
          groupAvoidance: "completely-avoid",
          unmetNeeds: [{ groupId: "g1", groupName: "Home", needs: [{ id: "n1", name: "At home" }] }],
          minimumImportance: "desirable",
          startSessionWithShortTask: false,
        },
      },
      active: { thing: outsideThing({ id: "step1" }), activeSince: "2026-12-20T08:40:00.000Z" },
    });
    expect(result.session).toBe(true);
    const view = service().session();
    expect(view.session.sessionStart?.toStoredText()).toBe("2026-12-20T08:30:00.000Z");
    expect(view.session.sessionDuration).toBe(duration({ minutes: 90 }));
    expect(view.remaining).toBe(duration({ minutes: 60 }));
    expect(view.session.avoidedGroups).toEqual(["Work"]);
    expect(view.session.groupAvoidanceType).toBe("completelyAvoid");
    expect(view.session.unmetNeeds).toEqual(["At home"]);
    expect(view.session.minimumImportanceRequired).toBeCloseTo(1 / 3);
    expect(view.session.startSessionWithShortTask).toBe(false);
    expect(view.active?.thing.id).toBe("step1");
    expect(view.session.activeThingSetDate?.toStoredText()).toBe("2026-12-20T08:40:00.000Z");
  });

  test("with no settings, the session stays as it is", () => {
    expect(run().session).toBe(false);
    expect(existsSync(join(vault, "Life/Things/Session.md"))).toBe(false);
  });
});

describe("checkOutsideNext", () => {
  test("both pick nothing", () => {
    run();
    const check = checkOutsideNext(service(), { thing: null, reason: "noAvailableTime", availableMinutes: 0 });
    expect(check).toEqual({
      same: true,
      availableMinutes: 0,
      outside: { id: null, name: null, reason: "noAvailableTime" },
      eva: { id: null, name: null, reason: "noSessionTime" },
    });
  });
});

describe("importOutsideThings, the edge cases", () => {
  const error = (action: () => unknown): string => {
    try {
      action();
      return "no error";
    } catch (caught) {
      return isEvaError(caught) ? caught.code : String(caught);
    }
  };

  test("a folder that the scan skips fails before any write, also in a dry run", () => {
    expect(error(() => run({ folders: { g2: ".eva/Work" }, dryRun: true }))).toBe("thing_invalid");
    expect(error(() => run({ folders: { g2: ".eva/Work" } }))).toBe("thing_invalid");
    expect(existsSync(join(vault, "Life"))).toBe(false);
  });

  test("an avoided group in a folder that the scan skips fails before any write", () => {
    const settings = {
      settings: {
        avoidedGroups: [{ id: "g2", name: "Work" }],
        groupAvoidance: "avoid",
        minimumImportance: "negligible",
      },
    };
    expect(error(() => run({ folders: { g2: "Projects/x/repos/clone-1/app" }, settings }))).toBe("thing_invalid");
    expect(existsSync(join(vault, "Life"))).toBe(false);
  });

  test("an id with spaces around it is trimmed, so a second run skips it", () => {
    const spaced = { things: [outsideThing({ id: " sp1 ", name: "Spaced" })] };
    expect(importOutsideThings(service(), { list: spaced, folders: {} }).created.map(({ id }) => id)).toEqual(["sp1"]);
    const second = importOutsideThings(service(), { list: spaced, folders: {} });
    expect([second.created, second.failed, second.skipped.map(({ reason }) => reason)]).toEqual([[], [], ["exists"]]);
  });

  test("an emptied name or description is blank text, as the outside app stores it", () => {
    const blank = {
      things: [
        outsideThing({ id: "b1", name: "", description: "Only a description" }),
        outsideThing({ id: "b2", description: "" }),
      ],
    };
    const result = importOutsideThings(service(), { list: blank, folders: {} });
    expect(result.created.map(({ name }) => name)).toEqual(["Only a description", "A Thing"]);
    const check = checkOutsideNext(service(), {
      thing: outsideThing({ id: "b1", name: "" }),
      reason: null,
      availableMinutes: 30,
    });
    expect(check.outside.name).toBeNull();
  });

  test("an empty completion date is refused", () => {
    expect(
      error(() =>
        importOutsideThings(service(), { list: { things: [outsideThing({ completionDates: [null] })] }, folders: {} }),
      ),
    ).toBe("thing_invalid");
  });

  test("an avoided group that shares its folder with another group gives a warning, also in a dry run", () => {
    const settings = { settings: { avoidedGroups: [{ id: "g2", name: "Work" }], minimumImportance: "negligible" } };
    const shared = run({ folders: {}, settings, dryRun: true });
    expect(shared.warnings).toEqual([
      'The avoided group "Work" shares the folder "Life/Things" with "Home". Give it a folder of its own.',
    ]);
    expect(shared.session).toBe(false);
    expect(run({ settings, dryRun: true }).warnings).toEqual([]);
  });

  test("an empty list creates nothing", () => {
    expect(importOutsideThings(service(), { list: { things: [] }, folders: {} }).created).toEqual([]);
  });
});

describe("checkOutsideNext, with one Thing that only can win", () => {
  beforeEach(() => {
    importOutsideThings(service(), { list: { things: [outsideThing({ id: "only", name: "Only" })] }, folders: {} });
  });

  test("the same Thing", () => {
    const check = checkOutsideNext(service(), {
      thing: outsideThing({ id: "only" }),
      reason: null,
      availableMinutes: 30,
    });
    expect(check.same).toBe(true);
    expect(check.eva).toEqual({ id: "only", name: "Only", reason: null });
  });

  test("another Thing", () => {
    const check = checkOutsideNext(service(), {
      thing: outsideThing({ id: "other" }),
      reason: null,
      availableMinutes: 30,
    });
    expect(check.same).toBe(false);
  });

  test("nothing on one side only", () => {
    const check = checkOutsideNext(service(), { thing: null, reason: "nothingAvailable", availableMinutes: 30 });
    expect(check.same).toBe(false);
  });
});
