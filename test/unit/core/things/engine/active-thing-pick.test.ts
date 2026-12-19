import { describe, expect, test } from "bun:test";
import { NeedDefinition, ThingGroup } from "../../../../../src/core/things/engine/models.ts";
import {
  getSchedule,
  heldBackByUnmetNeeds,
  pickActiveThing,
  validNeedIdsByGroup,
} from "../../../../../src/core/things/engine/prioritization.ts";
import { ThingSet } from "../../../../../src/core/things/engine/thing-set.ts";
import { Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ThingsUser } from "../../../../../src/core/things/engine/user.ts";
import { duration, ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

// The app and the CLI both call pickActiveThing with the person's user, so both respect the unmet Needs like the
// session schedule does: a Thing that needs an unmet Need is not ready, so it is never picked.
const now = ZonedDate.of("UTC", 2000, 10, 10, 10);
const hour = duration({ hours: 1 });
const home = new ThingGroup("g1", [new NeedDefinition("Car", "car")]);
const needsCar = new Thing({ id: "drive", groupId: "g1", name: "Drive", importance: 1, needs: ["car"] });
const other = new Thing({ id: "read", groupId: "g1", name: "Read", importance: 0.5 });
const carUnmet = new ThingsUser({ id: "u1", unmetNeeds: new Map([["g1", ["car"]]]) });

const pick = (user: ThingsUser, things: Thing[]): Thing | null =>
  pickActiveThing({ user, allThings: new ThingSet(things), groups: [home], date: now, availableTime: hour });

describe("pickActiveThing", () => {
  test("never picks a Thing that needs a Need the person marked as unmet", () => {
    expect(pick(carUnmet, [needsCar, other])).toBe(other);
  });

  test("picks the same Thing as the session schedule's first entry", () => {
    const schedule = getSchedule({
      thingsToSchedule: new ThingSet([needsCar, other]),
      start: now,
      endOfAvailableTime: now.add(hour),
      avoidedGroups: carUnmet.avoidedGroups,
      groupAvoidanceType: carUnmet.groupAvoidanceType,
      unmetNeeds: carUnmet.unmetNeeds,
      minimumImportance: carUnmet.minimumImportanceRequired,
      validNeedIdsByGroup: validNeedIdsByGroup([home]),
    });
    expect(pick(carUnmet, [needsCar, other])).toBe(schedule[0]!);
  });

  test("picks the Thing when its Need is met", () => {
    expect(pick(new ThingsUser({ id: "u1" }), [needsCar, other])).toBe(needsCar);
  });

  test("ignores an unmet Need that the group no longer defines (a ghost Need)", () => {
    const ghost = new Thing({ id: "ghost", groupId: "g1", name: "Ghost", importance: 1, needs: ["gone"] });
    const goneUnmet = new ThingsUser({ id: "u1", unmetNeeds: new Map([["g1", ["gone"]]]) });
    expect(pick(goneUnmet, [ghost, other])).toBe(ghost);
  });

  test("finds nothing when every candidate needs an unmet Need, and says which Things the Needs hold back", () => {
    expect(pick(carUnmet, [needsCar])).toBeNull();
    const heldBack = (user: ThingsUser, things: Thing[]): Thing[] => [
      ...heldBackByUnmetNeeds({
        user,
        allThings: new ThingSet(things),
        groups: [home],
        date: now,
        availableTime: hour,
      }),
    ];
    expect(heldBack(carUnmet, [needsCar, other])).toEqual([needsCar]);
    expect(heldBack(new ThingsUser({ id: "u1" }), [needsCar])).toEqual([]);
  });

  test("uses the person's other settings: avoided groups, avoidance type and minimum importance", () => {
    const strict = new ThingsUser({ id: "u1", minimumImportanceRequired: 0.75 });
    expect(pick(strict, [other])).toBeNull();
    const avoiding = new ThingsUser({ id: "u1", avoidedGroups: ["g1"], groupAvoidanceType: "completelyAvoid" });
    expect(pick(avoiding, [other])).toBeNull();
  });
});
