import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { NeedDefinition, ThingGroup } from "../../../../src/core/things/engine/models.ts";
import { pickActiveThing } from "../../../../src/core/things/engine/prioritization.ts";
import { thingToMap } from "../../../../src/core/things/engine/stored.ts";
import { Dependency, Thing } from "../../../../src/core/things/engine/thing.ts";
import { ThingSet } from "../../../../src/core/things/engine/thing-set.ts";
import { ThingsUser } from "../../../../src/core/things/engine/user.ts";
import { duration, ZonedDate } from "../../../../src/core/things/engine/zoned-date.ts";
import { readHeader, splitThingFile, writeThingFields } from "../../../../src/core/things/thing-file.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";
import { fileNameOf } from "../../../../src/core/things/thing-paths.ts";

const zone = "Europe/Madrid";
let vault: string;
let now: Date;
let ids: number;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-things-service-"));
  now = new Date("2026-12-20T09:00:00Z");
  ids = 0;
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function service(owner: "person" | "eva" = "person"): ThingsService {
  return new ThingsService({
    vaultPath: vault,
    owner,
    clock: { now: () => now },
    timeZone: () => zone,
    newId: () => `id-${String(++ids)}`,
  });
}

function put(path: string, text = ""): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), text);
}

const read = (path: string): string => readFileSync(join(vault, path), "utf-8");

function code(action: () => unknown): string {
  try {
    action();
    return "no error";
  } catch (error) {
    return isEvaError(error) ? error.code : (error as Error).message;
  }
}

describe("a Thing through its life", () => {
  test("each step is correct on disk", () => {
    const things = service();
    const created = things.create({ name: "Call the bank", fields: { description: "About the card." } });
    expect(created.path).toBe("Life/Things/Call the bank.thing.md");
    expect(read(created.path)).toContain("id: id-1\n");
    expect(read(created.path)).toContain("About the card.\n");

    now = new Date("2026-12-20T09:05:00Z");
    const edited = things.edit("id-1", { name: "Call the bank today", importance: 1, needs: ["by phone"] });
    expect(edited.path).toBe("Life/Things/Call the bank today.thing.md");
    expect(existsSync(join(vault, created.path))).toBe(false);
    expect(read(edited.path)).toContain("importance: critical\n");
    expect(read(edited.path)).toContain("updateDate: 2026-12-20T10:05:00+01:00\n");
    expect(things.needs()).toEqual([{ name: "by phone", sentence: "" }]);

    const completed = things.complete("id-1");
    expect(read(completed.path)).toContain("completionDates:\n  - 2026-12-20T10:05:00+01:00\n");
    expect(things.list().things).toEqual([]);
    expect(things.list({ includeFinished: true }).things.map(({ path }) => path)).toEqual([completed.path]);

    things.removeCompletion("id-1", completed.thing.completionDates[0] ?? ZonedDate.of(zone, 2000));
    expect(read(completed.path)).not.toContain("completionDates");

    const rejected = things.reject("id-1", { needs: ["by phone", "Bank open"] });
    expect(read(rejected.path)).toContain("lastRejection: 2026-12-20T10:05:00+01:00\n");
    expect(things.needs().map(({ name }) => name)).toEqual(["by phone", "Bank open"]);
    expect(things.session().session.unmetNeeds).toEqual(["Bank open"]);

    const deleted = things.delete("id-1");
    expect(read(deleted.path)).toContain("deletionDate: 2026-12-20T10:05:00+01:00\n");
    expect(things.list().things).toEqual([]);
    expect(things.list({ includeDeleted: true }).things).toHaveLength(1);

    const restored = things.restore(deleted.path);
    expect(read(restored.path)).not.toContain("deletionDate");
    expect(things.list().things.map(({ thing }) => thing.id)).toEqual(["id-1"]);
  });

  test("a name that a file name cannot hold stays in the header, and a taken name gets a number", () => {
    const things = service();
    const first = things.create({ name: "Pay A/B" });
    expect(first.path).toBe("Life/Things/Pay A-B.thing.md");
    expect(read(first.path)).toContain("name: Pay A/B\n");
    expect(first.thing.name).toBe("Pay A/B");
    const second = things.create({ name: "Pay A-B" });
    expect(second.path).toBe("Life/Things/Pay A-B (2).thing.md");
    expect(second.thing.name).toBe("Pay A-B");
    expect(fileNameOf(" con. ")).toBe("_con");
    expect(fileNameOf("Nul.txt")).toBe("_Nul.txt");
    expect(fileNameOf("😀".repeat(130))).toBe("😀".repeat(120));
    expect(fileNameOf("???")).toBe("---");
    expect(fileNameOf("..")).toBe("Thing");
  });

  test("a move changes the folder and the group, and a dependency on the Thing still holds", () => {
    const things = service();
    const soil = things.create({ name: "Buy soil" });
    const plant = things.create({ name: "Plant" });
    expect(plant.thing.dependencies).toEqual([]);
    put("Projects/2026-01-01-0000-garden/AGENTS.md", "# Garden\n");
    const moved = things.move("id-1", "Projects/2026-01-01-0000-garden");
    expect(moved.path).toBe("Projects/2026-01-01-0000-garden/Buy soil.thing.md");
    expect(moved.thing.groupId).toBe("Projects/2026-01-01-0000-garden");
    put("Life/Things/Plant.thing.md", `---\nid: id-2\ndependencies:\n  - thingId: ${String(soil.thing.id)}\n---\n`);
    expect(things.get("id-2").thing.dependencies[0]?.groupId).toBe("Projects/2026-01-01-0000-garden");
    expect(things.move("id-1", "Projects/2026-01-01-0000-garden").path).toBe(moved.path);
  });

  test("an invalid Thing, a wrong folder and an unknown Thing are refused with their codes", () => {
    const things = service();
    expect(code(() => things.create({ name: " " }))).toBe("thing_invalid");
    expect(code(() => things.create({ name: "x", folder: "../outside" }))).toBe("thing_invalid");
    expect(code(() => things.create({ name: "x", folder: ".eva/Things" }))).toBe("thing_invalid");
    expect(code(() => service("eva").create({ name: "x", folder: "Life/Things" }))).toBe("thing_invalid");
    expect(code(() => things.get("nothing"))).toBe("thing_not_found");
    put("Life/Things/Broken.thing.md", "---\nwaitUnit: fortnight\n---\n");
    expect(code(() => things.get("Life/Things/Broken.thing.md"))).toBe("thing_not_found");
  });

  test("a circular dependency is refused", () => {
    const things = service();
    put("Life/Things/A.thing.md", "---\nid: a\ndependencies: [b]\n---\n");
    put("Life/Things/B.thing.md", "---\nid: b\n---\n");
    expect(
      code(() => things.edit("b", { dependencies: [new Dependency("a", "Life/Things", "temporallyFinished", "b")] })),
    ).toBe("thing_invalid");
  });
});

describe("hand-written files", () => {
  test("a file with no id gets one only when Eva changes it or refers to it", () => {
    put("Life/Things/By hand.thing.md", "Some words.\n");
    const things = service();
    expect(things.get("Life/Things/By hand.thing.md").storedId).toBe(false);
    expect(read("Life/Things/By hand.thing.md")).toBe("Some words.\n");
    const stored = things.complete("Life/Things/By hand.thing.md");
    expect(stored.thing.id).toBe("id-1");
    expect(read(stored.path)).toBe(
      "---\ncompletionDates:\n  - 2026-12-20T10:00:00+01:00\nupdateDate: 2026-12-20T10:00:00+01:00\nid: id-1\n---\nSome words.\n",
    );
  });

  test("a copied file with the same id gets its own id on its next write", () => {
    put("Life/Things/Task.thing.md", "---\nid: same\n---\n");
    put("Life/Things/Task (2).thing.md", "---\nid: same\n---\n");
    const things = service();
    const copy = things.edit("Life/Things/Task (2).thing.md", { importance: 0 });
    expect(copy.thing.id).toBe("id-1");
    expect(read(copy.path)).toContain("id: id-1\n");
    expect(things.get("same").path).toBe("Life/Things/Task.thing.md");
  });
});

describe("the session", () => {
  test("the Needs and the session survive a restart", () => {
    const first = service();
    first.saveNeed("At home", "I am at home.");
    first.saveNeed("at HOME", "I am in my flat.");
    first.saveNeed("No rain", "It does not rain.");
    first.create({ name: "Water the plants", fields: { needs: ["at home"] } });
    first.setUnmetNeeds(["no rain"]);
    first.setSessionSettings({
      avoidedGroups: ["Projects/2026-01-01-0000-work"],
      groupAvoidanceType: "avoid",
      minimumImportanceRequired: 0.25,
      startSessionWithShortTask: false,
    });
    const pick = first.startSession(duration({ hours: 1 }));
    expect(pick.active?.thing.name).toBe("Water the plants");

    const second = service();
    expect(second.needs()).toEqual([
      { name: "At home", sentence: "I am in my flat." },
      { name: "No rain", sentence: "It does not rain." },
    ]);
    const view = second.session();
    expect(view.active?.thing.name).toBe("Water the plants");
    expect(view.session).toMatchObject({
      unmetNeeds: ["No rain"],
      avoidedGroups: ["Projects/2026-01-01-0000-work"],
      groupAvoidanceType: "avoid",
      minimumImportanceRequired: 0.25,
      startSessionWithShortTask: false,
      sessionDuration: duration({ hours: 1 }),
    });
    expect(view.remaining).toBe(duration({ hours: 1 }));
    expect(read("Life/Things/Needs.md")).toContain("- **At home**: I am in my flat.\n");
    expect(read("Life/Things/Session.md")).toContain("sessionDuration: 1h\n");

    second.removeNeed("no rain");
    expect(second.session().session.unmetNeeds).toEqual([]);
    expect(second.needs().map(({ name }) => name)).toEqual(["At home"]);

    second.complete("id-1");
    expect(second.session().active).toBeNull();
    expect(second.endSession().remaining).toBe(0);
    expect(second.pickActive()).toEqual({ active: null, reason: "noSessionTime", heldBack: 0 });
  });

  test("an unmet Need holds a Thing back, and the pick says so", () => {
    const things = service();
    things.create({ name: "Water the plants", fields: { needs: ["At home"] } });
    things.setUnmetNeeds(["At home"]);
    expect(things.startSession(duration({ hours: 1 }))).toEqual({ active: null, reason: "nothingToDo", heldBack: 1 });
    things.setUnmetNeeds([]);
    expect(things.pickActive().active?.thing.name).toBe("Water the plants");
    expect(things.pickActive({ avoid: ["id-1"] }).reason).toBe("nothingToDo");
  });

  test("a first write of the session that only clears a field makes a valid file", () => {
    const things = service();
    things.setUnmetNeeds([]);
    expect(things.session().session.unmetNeeds).toEqual([]);
    expect(read("Life/Things/Session.md")).toBe("---\n---\n");
  });

  test("the preview of a pick names the Things that an unmet Need holds back, and writes nothing (#1413)", () => {
    const things = service();
    things.create({ name: "Water the plants", fields: { needs: ["At home"] } });
    expect(things.previewPick()).toEqual({ thing: null, reason: "noSessionTime", heldBack: [] });
    things.setUnmetNeeds(["At home"]);
    things.startSession(duration({ hours: 1 }));
    const before = read("Life/Things/Session.md");
    const preview = things.previewPick();
    expect(preview.reason).toBe("nothingToDo");
    expect(preview.heldBack.map((entry) => entry.thing.name)).toEqual(["Water the plants"]);
    things.setUnmetNeeds([]);
    expect(things.previewPick().thing?.thing.name).toBe("Water the plants");
    expect(things.previewPick({ avoid: ["id-1"] }).thing).toBeNull();
    expect(things.session().active).toBeNull();
    expect(read("Life/Things/Session.md")).not.toContain("activeThing:");
    expect(before).not.toContain("activeThing:");
  });

  test("a broken session file reads its good fields and reports the others", () => {
    put(
      "Life/Things/Session.md",
      "---\nsessionDuration: 15\nunmetNeeds: [Rain]\nstartSessionWithShortTask: maybe\n---\n",
    );
    const view = service().session();
    expect(view.session.unmetNeeds).toEqual(["Rain"]);
    expect(view.problems).toEqual([
      "sessionDuration: 15 is not a duration such as 45m or 1h 30m",
      "startSessionWithShortTask: must be true or false",
    ]);
    put("Life/Things/Session.md", "---\n- a\n---\n");
    expect(service().session().problems).toEqual(["the header of the session is not valid YAML"]);
  });

  test("Eva's session, Needs and Things live in .eva/Things", () => {
    const eva = service("eva");
    eva.saveNeed("Online", "The network works.");
    eva.create({ name: "Morning briefing" });
    eva.startSession(duration({ minutes: 30 }));
    expect(existsSync(join(vault, ".eva/Things/Morning briefing.thing.md"))).toBe(true);
    expect(existsSync(join(vault, ".eva/Things/Needs.md"))).toBe(true);
    expect(existsSync(join(vault, ".eva/Things/Session.md"))).toBe(true);
    expect(service().list().things).toEqual([]);
  });
});

describe("the pick of the active Thing", () => {
  test("the files give the same pick as the engine on the same Things in memory", () => {
    const date = ZonedDate.of(zone, 2026, 12, 21, 18, 30);
    now = new Date(date.microsecondsSinceEpoch / 1000);
    const group = "Life/Things";
    const inMemory = [
      new Thing({ id: "a", groupId: group, name: "Short", durationMax: duration({ minutes: 5 }), importance: 1 / 3 }),
      new Thing({
        id: "b",
        groupId: group,
        name: "Deadline",
        importance: 2 / 3,
        finishDate: ZonedDate.of(zone, 2026, 12, 22),
        durationMin: duration({ minutes: 30 }),
        durationMax: duration({ minutes: 45 }),
      }),
      new Thing({ id: "c", groupId: group, name: "Needs rain", importance: 1, needs: ["Rain"] }),
      new Thing({
        id: "d",
        groupId: group,
        name: "Weekly",
        importance: 2 / 3,
        repetitions: 1,
        repetitionsUnit: "week",
        completionDates: [ZonedDate.of(zone, 2026, 12, 15, 9)],
      }),
      new Thing({
        id: "e",
        groupId: group,
        name: "Rejected",
        importance: 1,
        lastRejection: date.subtract(duration({ minutes: 10 })),
      }),
    ];
    for (const thing of inMemory)
      put(
        `${group}/${String(thing.name)}.thing.md`,
        writeThingFields(null, { ...thingToMap(thing), name: null }, zone),
      );
    const things = service();
    things.saveNeed("Rain", "It rains.");
    things.setUnmetNeeds(["rain"]);
    things.setSessionSettings({ startSessionWithShortTask: true });

    const picks: (string | null)[] = [];
    for (const [length, first] of [
      [duration({ hours: 2 }), false],
      [duration({ hours: 2 }), true],
      [duration({ minutes: 10 }), false],
    ] as const) {
      things.endSession();
      things.setUnmetNeeds(["Rain"]);
      const user = new ThingsUser({
        sessionStart: date,
        sessionDuration: length,
        unmetNeeds: new Map([[group, ["Rain"]]]),
      });
      const expected = pickActiveThing({
        user,
        allThings: new ThingSet([...inMemory].sort((x, y) => (String(x.name) < String(y.name) ? -1 : 1))),
        groups: [new ThingGroup(group, [new NeedDefinition("Rain", "Rain")])],
        date,
        availableTime: length,
        preferShortDuration: first,
      });
      const picked = first ? things.startSession(length) : (things.startSession(length), things.pickActive());
      picks.push(expected?.id ?? null);
      expect(picked.active?.thing.id ?? null).toBe(expected?.id ?? null);
    }
    // Each case picks another Thing, so the check is not trivial.
    expect(new Set(picks).size).toBeGreaterThan(1);
  });
});

describe("the clean-up", () => {
  test("a Thing deleted 30 days ago is erased with the dependencies on it, and a finished Thing stays", () => {
    put("Life/Things/Old.thing.md", "---\nid: old\ndeletionDate: 2026-11-01T10:00:00+01:00\n---\n");
    put("Life/Things/Recent.thing.md", "---\nid: recent\ndeletionDate: 2026-12-01T10:00:00+01:00\n---\n");
    put("Life/Things/Done.thing.md", "---\nid: done\ncompletionDates: [2025-01-01]\n---\n");
    put("Life/Things/Waits.thing.md", "---\nid: waits\ndependencies: [old, done]\n---\n");
    put("Life/Things/Session.md", "---\nactiveThing: old\n---\n");
    const things = service();
    expect(things.cleanUp()).toEqual(["Life/Things/Old.thing.md"]);
    expect(existsSync(join(vault, "Life/Things/Old.thing.md"))).toBe(false);
    expect(existsSync(join(vault, "Life/Things/Done.thing.md"))).toBe(true);
    expect(things.get("waits").thing.dependencies.map(({ thingId }) => thingId)).toEqual(["done"]);
    expect(things.session().session.activeThing).toBeNull();
    expect(things.cleanUp()).toEqual([]);
  });
});

describe("review cases", () => {
  test("a folder that the scan skips, a link, or a name that Windows refuses is no place for a Thing", () => {
    const things = service();
    put("Outside/x.md");
    symlinkSync(join(vault, "Outside"), join(vault, "Linked"));
    for (const folder of [
      "Projects/2026-01-01-0000-app/repos/clone-1/app",
      "Life/node_modules",
      "Linked",
      "Linked/deeper",
      "Life/a:b",
      "Life/CON",
      "Life/dot.",
      "C:/x",
    ])
      expect(code(() => things.create({ name: "x", folder }))).toBe("thing_invalid");
    expect(things.create({ name: "x", folder: "New/Deep" }).path).toBe("New/Deep/x.thing.md");
  });

  test("a value that Eva could not read back is refused, and the file stays as it was", () => {
    const things = service();
    const entry = things.create({ name: "A" });
    const before = read(entry.path);
    expect(code(() => things.edit("id-1", { importance: 5 }))).toBe("thing_invalid");
    expect(code(() => things.create({ name: "B", fields: { importance: -1 } }))).toBe("thing_invalid");
    expect(read(entry.path)).toBe(before);
    expect(existsSync(join(vault, "Life/Things/B.thing.md"))).toBe(false);
  });

  test("a refused change adds no Need to the list", () => {
    const things = service();
    put("Life/Things/A.thing.md", "---\nid: a\ndependencies: [b]\n---\n");
    put("Life/Things/B.thing.md", "---\nid: b\n---\n");
    const circular = new Dependency("a", "Life/Things", "temporallyFinished", "b");
    expect(code(() => things.edit("b", { needs: ["Ghost"], dependencies: [circular] }))).toBe("thing_invalid");
    expect(things.needs()).toEqual([]);
  });

  test("a dependency on a file with no id gets the real id of that file", () => {
    put("Life/Things/Target.thing.md", "By hand.\n");
    const things = service();
    things.create({ name: "Waits" });
    const target = things.get("Life/Things/Target.thing.md");
    things.edit("id-1", { dependencies: [Dependency.ofThing(target.thing, "fullyFinished", "id-1")] });
    const waits = things.get("id-1").thing;
    expect(waits.dependencies.map(({ thingId, groupId }) => [thingId, groupId])).toEqual([["id-2", "Life/Things"]]);
    expect(read("Life/Things/Target.thing.md")).toContain("id: id-2\n");
    expect(read("Life/Things/Waits.thing.md")).not.toContain("path:");
  });

  test("a Unicode name in another form, such as from macOS, is found and written", () => {
    const decomposed = "Cafe\u0301";
    put(`Life/Things/${decomposed}.thing.md`, "---\nid: cafe\n---\n");
    const things = service();
    expect(things.get(`Life/Things/Café.thing.md`).thing.id).toBe("cafe");
    expect(things.complete("cafe").thing.completionDates).toHaveLength(1);
  });

  test("a rename that changes only the case keeps the name", () => {
    const things = service();
    things.create({ name: "call mum" });
    expect(things.edit("id-1", { name: "Call mum" }).path).toBe("Life/Things/Call mum.thing.md");
    expect(things.list().things).toHaveLength(1);
  });

  test("a copy with a copy name never takes the id, also when its path is shorter", () => {
    put("Life/Things/Write the quarterly report.thing.md", "---\nid: report\n---\n");
    put("Life/Report copy.thing.md", "---\nid: report\n---\n");
    const things = service();
    expect(things.get("report").path).toBe("Life/Things/Write the quarterly report.thing.md");
  });

  test("a rejection that says the Thing repeats records a completion, as the app does", () => {
    const things = service();
    things.create({ name: "Stretch" });
    const rejected = things.reject("id-1", { repetitions: 1, repetitionsUnit: "day" });
    expect(rejected.thing.completionDates).toHaveLength(1);
    expect(rejected.thing.lastRejection).not.toBeNull();
    const again = things.reject("id-1", { durationMax: duration({ minutes: 10 }) });
    expect(again.thing.completionDates).toHaveLength(1);
    expect(things.session().session.sessionDuration).toBe(again.thing.expectedDuration);
  });

  test("a new session keeps the active Thing, and its end clears it only when asked", () => {
    const things = service();
    things.create({ name: "Long", fields: { durationMin: duration({ minutes: 50 }), importance: 1 } });
    things.create({ name: "Short", fields: { durationMax: duration({ minutes: 5 }), importance: 1 } });
    expect(things.startSession(duration({ hours: 2 })).active?.thing.name).toBe("Short");
    things.edit("id-2", { importance: 0 });
    expect(things.startSession(duration({ hours: 3 })).active?.thing.name).toBe("Short");
    expect(things.endSession().session.activeThing).toBe("id-2");
    expect(things.endSession({ clearActive: true }).session.activeThing).toBeNull();
  });

  test("the clean-up also erases a deleted file with no id", () => {
    put("Life/Things/Old.thing.md", "---\ndeletionDate: 2026-01-01\n---\n");
    expect(service().cleanUp()).toEqual(["Life/Things/Old.thing.md"]);
  });

  test("the session and Needs files keep the text of the person", () => {
    put("Life/Things/Session.md", "---\nactiveThing: *nope\n---\nNotes I keep here.\n");
    const things = service();
    expect(things.session().problems).toEqual(["the header of the session is not valid YAML"]);
    things.setSessionSettings({ startSessionWithShortTask: false });
    expect(read("Life/Things/Session.md")).toBe(
      "---\nstartSessionWithShortTask: false\n---\n---\nactiveThing: *nope\n---\nNotes I keep here.\n",
    );
    things.setSessionSettings({ groupAvoidanceType: "avoid" });
    expect(read("Life/Things/Session.md")).toContain("groupAvoidanceType: avoid\n");
    expect(code(() => things.setSessionSettings({ minimumImportanceRequired: 5 }))).toBe("thing_invalid");

    put(
      "Life/Things/Needs.md",
      "# Needs\n\nMy notes about needs.\n\n- **At home**: I am at home.\n\n## Ideas\n\nMaybe more.\n",
    );
    things.saveNeed("Rain", "It rains.");
    things.create({ name: "Walk", fields: { needs: ["Sunny"] } });
    things.removeNeed("at home");
    expect(read("Life/Things/Needs.md")).toBe(
      "# Needs\n\nMy notes about needs.\n\n- **Rain**: It rains.\n- **Sunny**\n\n## Ideas\n\nMaybe more.\n",
    );
    expect(code(() => things.saveNeed("Sun", "It is sunny.\n- **Ghost**"))).toBe("thing_invalid");
    expect(code(() => things.saveNeed("A: b", ""))).toBe("thing_invalid");
  });
});

describe("second review cases", () => {
  // Only a file system that tells case apart holds two such files. Windows and macOS hold one.
  test.skipIf(process.platform !== "linux")(
    "a rename to the name of another file that differs only in case keeps both Things",
    () => {
      put("Life/Things/call mum.thing.md", "---\nid: a\n---\n");
      put("Life/Things/Call mum.thing.md", "---\nid: b\n---\n");
      const things = service();
      expect(things.edit("a", { name: "Call mum" }).path).toBe("Life/Things/Call mum (2).thing.md");
      expect(things.get("b").path).toBe("Life/Things/Call mum.thing.md");
    },
  );

  test("a description that would make the file larger than 64 KiB is refused before any write", () => {
    const things = service();
    things.create({ name: "A" });
    expect(code(() => things.edit("id-1", { description: "x".repeat(70_000) }))).toBe("thing_invalid");
    expect(things.edit("id-1", { description: "short" }).thing.description).toBe("short");
  });

  test("a dependency on the provisional id of a file follows the file when it gets its real id", () => {
    put("Life/Things/A.thing.md", "By hand.\n");
    put("Life/Things/B.thing.md", '---\nid: b\ndependencies: ["path:Life/Things/A.thing.md"]\n---\n');
    const things = service();
    things.complete("Life/Things/A.thing.md");
    expect(things.get("b").thing.dependencies.map(({ thingId, groupId }) => [thingId, groupId])).toEqual([
      ["id-1", "Life/Things"],
    ]);
  });

  test("a folder in another case uses the case of the disk, and a skipped folder in any case is refused", () => {
    const things = service();
    put("Life/Things/Keep.md");
    expect(things.create({ name: "X", folder: "life/things" }).path).toBe("Life/Things/X.thing.md");
    expect(things.list({ folder: "LIFE/things" }).things).toHaveLength(1);
    expect(code(() => things.create({ name: "Y", folder: "projects/p/Repos/clone-1" }))).toBe("thing_invalid");
    expect(code(() => things.create({ name: "Y", folder: "Life/Node_Modules" }))).toBe("thing_invalid");
  });
});

describe("the active Thing, the sorted list and the overview (#1411)", () => {
  test("setActive makes a chosen Thing active, and null clears it", () => {
    const things = service();
    const chosen = things.create({ name: "Chosen" });
    expect(things.setActive(chosen.thing.id ?? "").active?.thing.name).toBe("Chosen");
    expect(read("Life/Things/Session.md")).toContain("activeThing: id-1");
    expect(things.setActive(null).active).toBeNull();
  });

  test("setActive refuses a deleted Thing", () => {
    const things = service();
    const gone = things.create({ name: "Gone" });
    things.delete(gone.thing.id ?? "");
    expect(code(() => things.setActive("id-1"))).toBe("thing_invalid");
  });

  test("setActive gives a file with no id its real id first", () => {
    put("Life/Things/Plain.thing.md", "Some words.\n");
    const things = service();
    expect(things.setActive("Life/Things/Plain.thing.md").active?.thing.id).toBe("id-1");
    expect(read("Life/Things/Plain.thing.md")).toContain("id: id-1");
  });

  test("sorted lists the doable Things from best to worst, in the time given", () => {
    const things = service();
    things.create({ name: "Low", fields: { importance: 0 } });
    things.create({ name: "High", fields: { importance: 1 } });
    things.create({
      name: "Long",
      fields: { importance: 1, durationMin: duration({ hours: 2 }), durationMax: duration({ hours: 3 }) },
    });
    expect(things.sorted().map(({ thing }) => thing.name)).toEqual(["Long", "High", "Low"]);
    expect(things.sorted(duration({ hours: 1 })).map(({ thing }) => thing.name)).toEqual(["High", "Low"]);
    things.startSession(duration({ hours: 1 }));
    expect(things.sorted().map(({ thing }) => thing.name)).toEqual(["High", "Low"]);
  });

  test("sorted ignores the unmet Needs, as the app's sorted list does", () => {
    const things = service();
    things.create({ name: "Outside", fields: { needs: ["No rain"] } });
    things.setUnmetNeeds(["No rain"]);
    expect(things.sorted().map(({ thing }) => thing.name)).toEqual(["Outside"]);
  });

  test("the overview holds every Thing, also a finished and a deleted one", () => {
    const things = service();
    const done = things.create({ name: "Done" });
    const gone = things.create({ name: "Gone" });
    things.complete(done.thing.id ?? "");
    things.delete(gone.thing.id ?? "");
    const overview = things.overview();
    expect(overview.entries.map(({ thing }) => thing.name).sort()).toEqual(["Done", "Gone"]);
    expect(overview.zone).toBe(zone);
    expect(overview.remaining).toBe(0);
  });
});

describe("outside data and changes (#1414)", () => {
  test("onChange gets each Thing that an operation changed", () => {
    const changed: string[] = [];
    const things = new ThingsService({
      vaultPath: vault,
      owner: "person",
      clock: { now: () => now },
      timeZone: () => zone,
      newId: () => `id-${String(++ids)}`,
      onChange: (entry) => changed.push(`${entry.thing.id ?? ""} ${entry.path}`),
    });
    things.create({ name: "Call the bank" });
    things.edit("id-1", { name: "Call the bank today" });
    things.complete("id-1");
    expect(changed).toEqual([
      "id-1 Life/Things/Call the bank.thing.md",
      "id-1 Life/Things/Call the bank today.thing.md",
      "id-1 Life/Things/Call the bank today.thing.md",
    ]);
  });

  test("a key of outside data is written with no new update date and read back", () => {
    put("Life/Things/Pay.thing.md", "---\nimportance: critical\n---\n");
    const changed: string[] = [];
    const things = new ThingsService({
      vaultPath: vault,
      owner: "person",
      clock: { now: () => now },
      timeZone: () => zone,
      newId: () => `id-${String(++ids)}`,
      onChange: (entry) => changed.push(entry.path),
    });
    const entry = things.setHeaderData("Life/Things/Pay.thing.md", "calendar", { eventId: "e1", etag: '"1"' });
    expect(entry.thing.id).toBe("id-1");
    expect(read(entry.path)).toContain("calendar:\n  eventId: e1\n");
    expect(read(entry.path)).not.toContain("updateDate");
    expect(things.headerData("id-1", "calendar")).toEqual({ eventId: "e1", etag: '"1"' });
    things.setHeaderData("id-1", "calendar", null);
    expect(things.headerData("id-1", "calendar")).toBeUndefined();
    expect(changed).toEqual([]);
  });

  test("a key of the engine is refused as outside data", () => {
    const things = service();
    things.create({ name: "Pay" });
    expect(code(() => things.setHeaderData("id-1", "startDate", "2026-12-20"))).toBe("thing_invalid");
  });

  test("withStoredId writes a real id into a file that has none", () => {
    put("Life/Things/Pay.thing.md", "");
    const things = service();
    expect(things.withStoredId("Life/Things/Pay.thing.md").thing.id).toBe("id-1");
    expect(read("Life/Things/Pay.thing.md")).toContain("id: id-1\n");
  });
});

describe("the next ready Thing of Eva (#1415)", () => {
  const evaThing = (name: string, header: string): void => put(`.eva/Things/${name}.thing.md`, `---\n${header}\n---\n`);

  test("it is the engine's best Thing, with no session, every Need met and nothing written", () => {
    evaThing("Low", "id: low\nimportance: desirable");
    evaThing("High", "id: high\nimportance: critical\nneeds: [Rain]");
    evaThing("Later", "id: later\nimportance: critical\nstartDate: 2026-12-21T09:00:00+01:00");
    put("Life/Things/Person.thing.md", "---\nid: person\nimportance: critical\n---\n");
    put(".eva/Things/Session.md", "---\nsessionDuration: 0m\nunmetNeeds: [Rain]\nminimumImportanceRequired: 1\n---\n");
    const before = read(".eva/Things/Session.md");

    const things = service("eva");
    expect(things.nextReady()?.thing.id).toBe("high");
    expect(things.nextReady({ avoid: ["high"] })?.thing.id).toBe("low");
    expect(things.nextReady({ avoid: ["high", "low"] })).toBeNull();
    expect(read(".eva/Things/Session.md")).toBe(before);
    expect(existsSync(join(vault, ".eva/Things/Needs.md"))).toBe(false);
  });

  test("a Thing to avoid that is gone is no error", () => {
    evaThing("Here", "id: here");
    expect(service("eva").nextReady({ avoid: ["gone", ".eva/Things/Gone.thing.md"] })?.thing.id).toBe("here");
  });

  test("a Thing with a wait of 2 hours is ready again only after 2 hours", () => {
    evaThing("Check", "id: check\nrepetitions: 1\nrepetitionsUnit: anyTime\nwait: 2\nwaitUnit: hour");
    const things = service("eva");
    things.complete("check");
    now = new Date("2026-12-20T10:59:00Z");
    expect(things.nextReady()).toBeNull();
    now = new Date("2026-12-20T11:00:00Z");
    expect(things.nextReady()?.thing.id).toBe("check");
  });

  test("a Thing completed for good is never ready again, whatever its repetitions", () => {
    evaThing("Daily", "id: daily\nrepetitions: 1\nrepetitionsUnit: day");
    evaThing("Three", "id: three\nrepetitions: 3\nrepetitionsUnit: total");
    const things = service("eva");
    things.completeForGood("daily");
    things.completeForGood("three");
    expect(read(".eva/Things/Three.thing.md")).toContain("repetitions: 1\n");
    now = new Date("2027-01-20T09:00:00Z");
    expect(things.nextReady()).toBeNull();
    expect(things.list().things).toEqual([]);
    expect(things.list({ includeFinished: true }).things.map(({ thing }) => thing.completionDates.length)).toEqual([
      1, 1,
    ]);
  });
});

describe("an import from the outside app (#1416)", () => {
  test("create keeps a given id, and refuses an id that is taken or provisional", () => {
    const things = service();
    expect(things.create({ id: "aB3dE5", name: "Copied" }).thing.id).toBe("aB3dE5");
    expect(code(() => things.create({ id: "aB3dE5", name: "Again" }))).toBe("thing_invalid");
    expect(code(() => things.create({ id: "path:Life/Things/X.thing.md", name: "X" }))).toBe("thing_invalid");
    expect(code(() => things.create({ id: " ", name: "Blank" }))).toBe("thing_invalid");
  });

  test("importSession never keeps an active Thing that the vault does not have", () => {
    const things = service();
    const view = things.importSession({
      sessionStart: null,
      sessionDuration: null,
      activeThing: "missing",
      activeSince: null,
      unmetNeeds: ["No rain"],
      avoidedFolders: [],
      groupAvoidanceType: "avoid",
      minimumImportanceRequired: 0,
      startSessionWithShortTask: true,
    });
    expect(view.session.activeThing).toBeNull();
    expect(view.session.unmetNeeds).toEqual(["No rain"]);
    expect(things.needs().map((need) => need.name)).toEqual(["No rain"]);
  });

  test("previewPick picks for a given time", () => {
    const things = service();
    things.create({
      name: "Long",
      fields: { durationMin: duration({ hours: 2 }), durationMax: duration({ hours: 2 }) },
    });
    expect(things.previewPick({ availableTime: duration({ minutes: 30 }) }).reason).toBe("nothingToDo");
    expect(things.previewPick({ availableTime: duration({ hours: 3 }) }).thing?.thing.name).toBe("Long");
  });
});

describe("a file that a person wrote with no keys in its header (#1475)", () => {
  const texts: readonly [string, string, string][] = [
    ["an empty file", "", ""],
    ["only notes", "Some notes\n", "Some notes\n"],
    ["notes that start with a line of dashes", "---\nSome notes\n", "---\nSome notes\n"],
    ["a header with no keys", "---\n---\nSome notes\n", "Some notes\n"],
    ["a header with only a comment", "---\n# My comment\n---\nSome notes\n", "Some notes\n"],
  ];

  for (const [title, text, notes] of texts) {
    test(`${title}: a rename keeps the notes and the comments`, () => {
      put("Things/Water plants.thing.md", text);
      const renamed = service().edit("Things/Water plants.thing.md", { name: "Water the plants" });
      expect(renamed.path).toBe("Things/Water the plants.thing.md");
      expect(existsSync(join(vault, "Things/Water plants.thing.md"))).toBe(false);
      const written = read(renamed.path);
      expect(splitThingFile(written).body).toBe(notes);
      expect(readHeader(written)["id"]).toBe("id-1");
      expect(written.includes("# My comment\n")).toBe(text.includes("# My comment"));
      expect(renamed.thing.name).toBe("Water the plants");
      expect(renamed.thing.description).toBe(notes.trimEnd() === "" ? null : notes.trimEnd());
    });

    test(`${title}: a restore after a delete keeps the notes and the comments`, () => {
      put("Things/Water plants.thing.md", text);
      const things = service();
      const deleted = things.delete("Things/Water plants.thing.md");
      expect(deleted.thing.deletionDate).not.toBeNull();
      const restored = things.restore(deleted.path);
      expect(restored.thing.deletionDate).toBeNull();
      const written = read(restored.path);
      expect(splitThingFile(written).body).toBe(notes);
      expect(written.includes("# My comment\n")).toBe(text.includes("# My comment"));
    });

    test(`${title}: a restore of a Thing that is not deleted keeps the notes`, () => {
      put("Things/Water plants.thing.md", text);
      const restored = service().restore("Things/Water plants.thing.md");
      expect(splitThingFile(read(restored.path)).body).toBe(notes);
    });
  }
});
