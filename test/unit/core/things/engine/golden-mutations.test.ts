import { describe, test } from "bun:test";
import {
  enumOf,
  finishedStatusValues,
  FrequencyData,
  timePeriodValues,
  type FinishedStatus,
  type TimePeriod,
} from "../../../../../src/core/things/engine/models.ts";
import * as mutations from "../../../../../src/core/things/engine/mutations.ts";
import {
  dependencyToMap,
  thingFromStored,
  thingToMap,
  weeklyScheduleFromMap,
} from "../../../../../src/core/things/engine/stored.ts";
import { ThingSet } from "../../../../../src/core/things/engine/thing-set.ts";
import type { Thing } from "../../../../../src/core/things/engine/thing.ts";
import type { ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";
import {
  expectEveryCase,
  inputDate,
  inputGroup,
  inputThing,
  inputUser,
  loadCases,
  optionalInputDate,
} from "./golden-support.ts";

/** A Thing in the stored form, without null and empty fields, as the generator writes the Things of an answer. */
function storedWithoutEmpty(thing: Thing): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(thingToMap(thing)).filter(
      ([key, value]) => value !== null && !(Array.isArray(value) && value.length === 0) && key !== "documentType",
    ),
  );
}

function frequencyOf(map: unknown, zone: string): FrequencyData {
  const fields = map as Record<string, unknown>;
  return new FrequencyData(
    fields["repetitions"] as number,
    enumOf<TimePeriod>(timePeriodValues, fields["repetitionsUnit"], "repetitionsUnit"),
    fields["wait"] as number,
    enumOf<TimePeriod>(timePeriodValues, fields["waitUnit"], "waitUnit"),
    optionalInputDate(fields["finishDate"], zone),
  );
}

function encodeFrequency(frequency: FrequencyData): Record<string, unknown> {
  return {
    repetitions: frequency.repetitions,
    repetitionsUnit: timePeriodValues[frequency.repetitionsUnit],
    wait: frequency.wait,
    waitUnit: timePeriodValues[frequency.waitUnit],
    finishDate: frequency.finishDate?.toStoredText() ?? null,
  };
}

describe("the golden cases of the mutations, from the Dart original", () => {
  test("each mutation writes the fields of the original", () => {
    expectEveryCase(loadCases("mutations"), (testCase) => {
      const zone = testCase["zone"] as string;
      const now = inputDate(testCase["now"], zone);
      const library = new ThingSet((testCase["things"] as unknown[]).map((map) => inputThing(map, zone)));
      const things = [...library];
      const at = (index: unknown): Thing => things[index as number]!;
      const thing = at(testCase["thing"]);
      const other = at(testCase["other"]);
      const edited = inputThing(testCase["edited"], zone);
      const frequency = frequencyOf(testCase["frequency"], zone);
      const schedule = testCase["weeklySchedule"] === null ? null : weeklyScheduleFromMap(testCase["weeklySchedule"]);
      const user = inputUser(testCase["user"], zone);
      const newReference = testCase["newReference"] as { thingId: string; groupId: string };
      const criterion = enumOf<FinishedStatus>(finishedStatusValues, testCase["criterion"], "criterion");
      const removeIfEqual = testCase["removeIfEqual"] as boolean;
      const importance = testCase["importance"] as number;
      const date = (key: string): ZonedDate => inputDate(testCase[key], zone);
      let created = 0;
      const placeholder = mutations.reconcileNeeds(
        thing.needs,
        inputGroup(testCase["source"]),
        inputGroup(testCase["target"]),
        () => `new-${String(created++)}`,
      );
      const placeholderNames = new Map(placeholder.needsToAdd.map((need) => [need.id, need.name]));
      return {
        create: thingToMap(mutations.create(thing.groupId, testCase["createName"] as string | null, now)),
        complete: mutations.complete(thing, date("completion"), now),
        removeCompletion: mutations.removeCompletion(thing, date("removed"), now),
        reject: mutations.reject(now),
        softDeleteSwitch: mutations.softDeleteSwitch(
          inputThing(testCase["deletedSwitchThing"], zone),
          now,
          testCase["forceDeleted"] as boolean | null,
        ),
        edit: mutations.edit(thing, edited, now),
        frequencyChange: mutations.frequencyChange(frequency, now),
        isRecurrent: frequency.isRecurrent,
        isInfinite: frequency.isInfinite,
        fromThing: encodeFrequency(thing.frequency),
        rejectionFrequencyMeansDone: [
          mutations.rejectionFrequencyMeansDone(frequency),
          mutations.rejectionFrequencyMeansDone(null),
        ],
        scheduleChange: mutations.scheduleChange(optionalInputDate(testCase["start"], zone), schedule, now),
        importance: mutations.importance(importance, now),
        durations: mutations.durations(testCase["durationMin"] as number, testCase["durationMax"] as number, now),
        dependantsWithoutDependencyOn: [...mutations.dependantsWithoutDependencyOn(thing.asRef(), library)].map(
          storedWithoutEmpty,
        ),
        dependantsPointedTo: [...mutations.dependantsPointedTo(thing.asRef(), newReference, library, now)].map(
          storedWithoutEmpty,
        ),
        withDependencyOn: mutations.withDependencyOn(thing, other).map(dependencyToMap),
        withDependencyOnCriterion: mutations.withDependencyOn(thing, other, criterion).map(dependencyToMap),
        withDependencyCriterion: mutations
          .withDependencyCriterion(thing, other.asRef(), criterion)
          .map(dependencyToMap),
        withoutDependencyOn: mutations.withoutDependencyOn(thing, other.asRef()).map(dependencyToMap),
        dependenciesChange: mutations.dependenciesChange(other.dependencies, now),
        needsChange: mutations.needsChange(other.needs, now),
        reconcileNeeds: {
          needIds: placeholder.needIds.map((id) =>
            placeholderNames.has(id) ? `new:${String(placeholderNames.get(id))}` : id,
          ),
          needsToAdd: placeholder.needsToAdd.map((need) => need.name),
        },
        setActiveThing: mutations.setActiveThing(
          user,
          testCase["active"] === null ? null : at(testCase["active"]),
          removeIfEqual,
          now,
        ),
        sessionDuration: mutations.sessionDuration(testCase["sessionDuration"] as number, now),
        avoidedGroups: mutations.avoidedGroups(user.avoidedGroups),
        groupAvoidanceType: mutations.groupAvoidanceType(user.groupAvoidanceType),
        unmetNeeds: mutations.unmetNeeds(user.unmetNeeds),
        unmetNeedsForGroup: Object.fromEntries(
          mutations.unmetNeedsForGroup(user, testCase["unmetGroup"] as string, testCase["unmetIds"] as string[]),
        ),
        minimumImportanceRequired: mutations.minimumImportanceRequired(importance),
        startSessionWithShortTask: mutations.startSessionWithShortTask(removeIfEqual),
        rejectionChanges: mutations.rejectionChanges(user, thing, edited, now),
        remainingSessionTime: user.getRemainingSessionTime(now),
      };
    });
  });

  test("a stored document, with legacy and missing fields, reads as the original reads it", () => {
    expectEveryCase(loadCases("stored"), (testCase) =>
      thingToMap(
        thingFromStored(
          testCase["stored"] as Record<string, unknown>,
          testCase["id"] as string,
          testCase["groupId"] as string,
        ),
      ),
    );
  });
});
