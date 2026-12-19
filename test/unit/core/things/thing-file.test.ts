import { describe, expect, test } from "bun:test";
import {
  readHeader,
  readThingFile,
  splitThingFile,
  writeThingFields,
  type ThingFileContext,
} from "../../../../src/core/things/thing-file.ts";
import { complete, edit, reject, softDeleteSwitch } from "../../../../src/core/things/engine/mutations.ts";
import { thingToMap } from "../../../../src/core/things/engine/stored.ts";
import { Thing } from "../../../../src/core/things/engine/thing.ts";
import { DayTime, DayTimeFrame, WeekSchedule, WeeklySchedule } from "../../../../src/core/things/engine/schedule.ts";
import { duration, ZonedDate } from "../../../../src/core/things/engine/zoned-date.ts";

const zone = "Europe/Madrid";
const context: ThingFileContext = {
  name: "Water the plants",
  groupId: "Life/Things",
  zone,
  provisionalId: "path:Life/Things/Water the plants.thing.md",
  groupOf: (thingId) => (thingId === "buy-soil" ? "Projects/2026-01-01-0000-garden" : null),
};

const handWritten = `---
id: water-1
# How much it matters.
importance: critical
durationMin: 10m
durationMax: 1h
repetitions: 2
repetitionsUnit: week
wait: 1
waitUnit: day
startDate: 2026-12-20
finishDate: 2026-12-31T18:00
needs: [At home, No rain]
dependencies:
  - thingId: buy-soil
    completionCriteria: fullyFinished
  - other-thing
weeklySchedule:
  - timeFrame: { start: "09:00", end: "13:00" }
    monday: true
    friday: true
completionDates: [2026-12-18T10:12:00+01:00, "2026-12-19T08:00:00Z"]
lastRejection: 2026-12-19T12:00:00+01:00
deletionDate: 2026-12-19T13:00:00+01:00
updateDate: 2026-12-19T14:00:00+01:00
calendar: { event: abc, etag: "1" }
---

Use the **green** can.
`;

describe("reading a .thing.md file", () => {
  test("a hand-written file gives every field of the Thing", () => {
    const thing = readThingFile(handWritten, context);
    expect(thing.id).toBe("water-1");
    expect(thing.name).toBe("Water the plants");
    expect(thing.groupId).toBe("Life/Things");
    expect(thing.description).toBe("Use the **green** can.");
    expect(thing.importance).toBe(1);
    expect(thing.durationMin).toBe(duration({ minutes: 10 }));
    expect(thing.durationMax).toBe(duration({ hours: 1 }));
    expect([thing.repetitions, thing.repetitionsUnit, thing.wait, thing.waitUnit]).toEqual([2, "week", 1, "day"]);
    expect(thing.startDate?.equals(ZonedDate.of(zone, 2026, 12, 20))).toBe(true);
    expect(thing.finishDate?.equals(ZonedDate.of(zone, 2026, 12, 31, 18))).toBe(true);
    expect(thing.needs).toEqual(["At home", "No rain"]);
    expect(
      thing.dependencies.map((dependency) => [dependency.thingId, dependency.groupId, dependency.completionCriteria]),
    ).toEqual([
      ["buy-soil", "Projects/2026-01-01-0000-garden", "fullyFinished"],
      ["other-thing", "", "temporallyFinished"],
    ]);
    expect(thing.dependencies[0]?.dependantThingId).toBe("water-1");
    const entry = thing.weeklySchedule?.list?.[0];
    expect([entry?.timeFrame.start.toStringFormatted, entry?.timeFrame.end.toStringFormatted]).toEqual([
      "09:00",
      "13:00",
    ]);
    expect([entry?.monday, entry?.tuesday, entry?.friday]).toEqual([true, false, true]);
    expect(thing.completionDates.map((date) => [date.zone, date.hour])).toEqual([
      [zone, 10],
      [zone, 9],
    ]);
    expect(thing.lastRejection?.hour).toBe(12);
    expect(thing.deletionDate?.hour).toBe(13);
    expect(thing.updateDate?.hour).toBe(14);
  });

  test("a file with only a name is a Thing with the defaults, and a provisional id", () => {
    const thing = readThingFile("", context);
    expect(thing.id).toBe(context.provisionalId);
    expect(thing.description).toBeNull();
    const defaults = new Thing({ groupId: "Life/Things", id: context.provisionalId, name: "Water the plants" });
    expect(thing.key).toBe(defaults.key);
    expect(readThingFile("Just the text.\n", context).description).toBe("Just the text.");
  });

  test("a name in the header wins over the file name", () => {
    expect(readThingFile("---\nname: Pay A/B\n---\n", context).name).toBe("Pay A/B");
  });

  test("the original's stored form also reads: integers for enums and UTC dates", () => {
    const thing = readThingFile(
      "---\nrepetitionsUnit: 3\nwaitUnit: -1\nstartDate: 2026-12-20T08:00:00.000Z\n---\n",
      context,
    );
    expect([thing.repetitionsUnit, thing.waitUnit]).toEqual(["week", "total"]);
    expect(thing.startDate?.hour).toBe(9);
  });

  test("a broken file says what is wrong", () => {
    const reason = (text: string): string => {
      try {
        readThingFile(text, context);
        return "read";
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(reason("---\nid: [\n---\n")).toContain("the header is not valid YAML");
    expect(reason("---\n- a\n---\n")).toBe("the header is not a set of keys");
    expect(reason("---\ndurationMax: 15\n---\n")).toContain("is not a duration");
    expect(reason("---\nwaitUnit: fortnight\n---\n")).toContain("waitUnit must be one of");
    expect(reason("---\nstartDate: soon\n---\n")).toContain("is not a date");
    expect(reason("---\ncompletionDates: [soon]\n---\n")).toContain("is not a date");
    expect(reason("---\nneeds: At home\n---\n")).toBe("needs must be a list");
    expect(reason('---\nneeds: [""]\n---\n')).toBe("each need must be the name of a Need");
    expect(reason("---\ndependencies: [{}]\n---\n")).toContain("thingId");
    expect(reason("---\nweeklySchedule: [{ monday: true }]\n---\n")).toContain("timeFrame");
    expect(reason('---\nweeklySchedule: [{ timeFrame: { start: 9, end: "10:00" } }]\n---\n')).toContain("time of day");
    expect(reason("---\nweeklySchedule: [3]\n---\n")).toContain("timeFrame");
    expect(reason("---\nimportance: high\n---\n")).toContain("importance must be");
    expect(reason("---\nrepetitions: many\n---\n")).toContain("repetitions has a wrong value");
    expect(reason("---\nid: path:Life/x.thing.md\n---\n")).toContain("must not start with");
  });

  test("a header that is not closed is part of the body", () => {
    expect(splitThingFile("---\nid: x\n").header).toBeNull();
    expect(readHeader("no header")).toEqual({});
  });
});

describe("writing the fields of a mutation", () => {
  const now = ZonedDate.of(zone, 2026, 12, 20, 10, 30);

  test("a new Thing writes the core fields and the fields that are set, in the original's order", () => {
    const thing = new Thing({
      id: "new-1",
      groupId: "Life/Things",
      name: "Call the bank",
      description: "About the card.",
      importance: 2 / 3,
      updateDate: now,
    });
    const text = writeThingFields(null, { ...thingToMap(thing), name: null }, zone);
    expect(text).toBe(
      [
        "---",
        "id: new-1",
        "importance: mandatory",
        "durationMin: 0m",
        "durationMax: 5m",
        "repetitions: 1",
        "repetitionsUnit: total",
        "wait: 0",
        "waitUnit: day",
        "updateDate: 2026-12-20T10:30:00+01:00",
        "---",
        "About the card.",
        "",
      ].join("\n"),
    );
    const read = readThingFile(text, { ...context, name: "Call the bank", provisionalId: "unused" });
    expect(read.key).toBe(thing.key);
  });

  test("each mutation of the engine reads back as the Thing that it describes", () => {
    let text = handWritten;
    let thing = readThingFile(text, context);
    const steps = [
      (current: Thing) => complete(current, now, now),
      (_current: Thing) => reject(now),
      (current: Thing) => softDeleteSwitch(current, now),
      (current: Thing) =>
        edit(
          current,
          current.copyWith({
            importance: 0.4,
            description: "New text.",
            needs: ["Sunny"],
            weeklySchedule: new WeeklySchedule([
              new WeekSchedule(new DayTimeFrame(new DayTime(7, 5), new DayTime(8, 0)), { sunday: true }, "0"),
            ]),
            durationMax: duration({ hours: 2 }),
            finishDate: null,
          }),
          now,
        ),
    ];
    for (const step of steps) {
      const changes = step(thing);
      text = writeThingFields(text, changes, zone);
      const expected = readThingFile(writeThingFields(null, { ...thingToMap(thing), ...changes }, zone), context);
      thing = readThingFile(text, context);
      expect(thing.key).toBe(expected.key);
    }
    expect(thing.importance).toBe(0.4);
    expect(thing.description).toBe("New text.");
    expect(thing.finishDate).toBeNull();
    expect(thing.completionDates).toHaveLength(3);
    expect(text).toContain("# How much it matters.");
    expect(text).toContain('calendar: { event: abc, etag: "1" }');
    expect(text).toContain('start: "07:05"');
    expect(text).not.toContain("finishDate");
  });

  test("an edit with no change keeps the text as it is", () => {
    const thing = readThingFile(handWritten, context);
    expect(edit(thing, readThingFile(handWritten, context), now)).toEqual({});
  });

  test("a legacy priority and the keys that the file holds elsewhere are not written", () => {
    const text = writeThingFields(
      "---\npriority: 0.5\n---\n",
      { priority: null, groupId: "x", documentType: "Thing", creationId: "c", name: null },
      zone,
    );
    expect(text).toBe("---\n---\n");
    expect(writeThingFields(null, { name: "Pay A/B" }, zone)).toBe("---\nname: Pay A/B\n---\n");
  });
});

describe("edge cases of the file", () => {
  const now = ZonedDate.of(zone, 2026, 12, 20, 10, 30);

  test("each fence is a whole line, and a BOM or a space after the fence still opens the header", () => {
    expect(splitThingFile("---\nname: A ---\nid: 5\n---\nbody")).toEqual({
      header: "name: A ---\nid: 5\n",
      body: "body",
    });
    expect(splitThingFile("\uFEFF---\nid: abc\n---\nx").header).toBe("id: abc\n");
    expect(splitThingFile("--- \nid: a\n---\n").header).toBe("id: a\n");
    expect(splitThingFile("\uFEFFtext").body).toBe("text");
    expect(readThingFile("---\nnote: |\n  ---\n  more\nid: x\n---\n", context).id).toBe("x");
  });

  test("a file with Windows line ends keeps them", () => {
    const text = writeThingFields("---\r\nid: a\r\n---\r\nLine one.\r\nLine two.\r\n", reject(now), zone);
    expect(text.replace(/\r\n/gu, "")).not.toContain("\n");
    expect(text).toContain("lastRejection: 2026-12-20T10:30:00+01:00\r\n");
  });

  test("a header of comments only keeps them", () => {
    expect(writeThingFields("---\n# keep me\n---\nb\n", { description: "x" }, zone)).toBe("---\n# keep me\n---\nx\n");
  });

  test("a description keeps the spaces of its first line, and only blank lines around it go", () => {
    expect(readThingFile("---\n---\n\n    code\nmore\n\n", context).description).toBe("    code\nmore");
    expect(writeThingFields(null, { description: "\n  code\n\n" }, zone)).toBe("---\n---\n  code\n");
  });

  test("a numeric id, yes as a day, and a schedule with no entries", () => {
    const thing = readThingFile(
      '---\ndependencies: [12345, { thingId: 6 }]\nweeklySchedule: [{ timeFrame: { start: "08:00", end: "09:00" }, monday: yes, tuesday: "true" }]\n---\n',
      context,
    );
    expect(thing.dependencies.map(({ thingId }) => thingId)).toEqual(["12345", "6"]);
    expect([thing.weeklySchedule?.list?.[0]?.monday, thing.weeklySchedule?.list?.[0]?.tuesday]).toEqual([true, true]);
    expect(writeThingFields("---\nweeklySchedule: []\n---\n", { weeklySchedule: { list: [] } }, zone)).toBe(
      "---\n---\n",
    );
    expect(writeThingFields("---\nweeklySchedule: []\n---\n", { weeklySchedule: { list: null } }, zone)).toBe(
      "---\n---\n",
    );
  });

  test("a time of day out of range is refused", () => {
    expect(() =>
      readThingFile('---\nweeklySchedule: [{ timeFrame: { start: "25:99", end: "26:00" } }]\n---\n', context),
    ).toThrow("is not a time of day");
  });
});
