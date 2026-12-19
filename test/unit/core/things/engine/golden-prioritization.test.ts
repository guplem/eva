import { describe, test } from "bun:test";
import {
  getBest,
  getSchedule,
  getSorted,
  getThingsToDo,
  heldBackByUnmetNeeds,
  nextAvailabilityDate,
  pickActiveThing,
  validNeedIdsByGroup,
} from "../../../../../src/core/things/engine/prioritization.ts";
import { compareInts, dartSort } from "../../../../../src/core/things/engine/dart.ts";
import { ThingSet } from "../../../../../src/core/things/engine/thing-set.ts";
import { ThingLookup } from "../../../../../src/core/things/engine/thing.ts";
import type { Case } from "./golden-support.ts";
import {
  encodeDate,
  expectEveryCase,
  inputDate,
  inputGroup,
  inputThing,
  inputUser,
  loadCases,
  refOf,
} from "./golden-support.ts";

function run(testCase: Case): unknown {
  const zone = testCase["zone"] as string;
  const now = inputDate(testCase["now"], zone);
  const available = testCase["available"] as number;
  const fresh = (): ThingSet => new ThingSet((testCase["things"] as unknown[]).map((map) => inputThing(map, zone)));
  const library = fresh();
  const things = [...library];
  const groups = (testCase["groups"] as unknown[]).map(inputGroup);
  const user = inputUser(testCase["user"], zone);
  const validNeeds = validNeedIdsByGroup(groups);
  const avoid = new ThingSet(
    (testCase["avoid"] as number[]).map((index) => things[index]).filter((thing) => thing !== undefined),
  );
  const settings = {
    avoidedGroups: user.avoidedGroups,
    groupAvoidanceType: user.groupAvoidanceType,
    unmetNeeds: user.unmetNeeds,
    minimumImportance: user.minimumImportanceRequired,
    validNeedIdsByGroup: validNeeds,
  };
  const best = (preferShortDuration: boolean): ReturnType<typeof getBest> =>
    getBest({
      ...settings,
      allThings: library,
      avoidSelecting: avoid,
      date: now,
      availableTime: available,
      preferShortDuration,
    });
  const scheduleSet = fresh();
  const sortSet = fresh();
  const result: Record<string, unknown> = {
    validNeedIdsByGroup: Object.fromEntries(validNeeds),
  };
  result["getBest"] = nullableRef(best(false));
  // A lookup that the caller builds must give the same pick.
  const lookup = new ThingLookup(library);
  const withLookup = nullableRef(
    getBest({ ...settings, allThings: library, lookup, avoidSelecting: avoid, date: now, availableTime: available }),
  );
  if (withLookup !== result["getBest"]) result["getBest"] = `with a lookup: ${String(withLookup)}`;
  result["getBestShort"] = nullableRef(best(true));
  result["pickActiveThing"] = nullableRef(
    pickActiveThing({ user, allThings: library, groups, date: now, availableTime: available }),
  );
  result["heldBackByUnmetNeeds"] = [
    ...heldBackByUnmetNeeds({
      user,
      allThings: library,
      groups,
      date: now,
      availableTime: available,
      avoidSelecting: avoid,
    }),
  ].map(refOf);
  for (const onlyNow of [false, true]) {
    result[`getThingsToDo${onlyNow ? "Now" : ""}`] = [
      ...getThingsToDo({
        ...settings,
        allThings: library,
        thingsToFilter: library,
        date: now,
        endAvailableTime: now.add(available),
        includeOnlyThoseThatCanBeDoneAtGivenDate: onlyNow,
      }),
    ].map(refOf);
  }
  result["nextAvailabilityDate"] = encodeDate(nextAvailabilityDate(library, now));
  result["getSchedule"] = getSchedule({
    ...settings,
    thingsToSchedule: scheduleSet,
    start: now,
    endOfAvailableTime: now.add(available),
  }).map(refOf);
  result["scheduleSetAfter"] = [...scheduleSet].map((thing) => [refOf(thing), thing.completionDates.map(encodeDate)]);
  result["getSorted"] = getSorted({
    ...settings,
    allThings: sortSet,
    date: now,
    endAvailableTime: now.add(available),
  }).map(refOf);
  result["sortSetAfter"] = [...sortSet].map(refOf);
  return result;
}

const nullableRef = (thing: Parameters<typeof refOf>[0] | null): string | null =>
  thing === null ? null : refOf(thing);

describe("the golden cases of the prioritization, from the Dart original", () => {
  test("every function of the prioritization picks and orders the Things as the original", () => {
    expectEveryCase(loadCases("prioritization"), run);
  });

  test("many Things that tie until the last sort come out in the order of Dart's sort", () => {
    expectEveryCase(loadCases("ties"), run);
  });

  test("Dart's sort, which is not stable above 32 items, orders equal items as the original", () => {
    expectEveryCase(loadCases("sorts"), (testCase) => {
      const keys = testCase["keys"] as number[];
      const order = keys.map((_, index) => index);
      dartSort(order, (a, b) => compareInts(keys[a] ?? 0, keys[b] ?? 0));
      return order;
    });
  });
});
