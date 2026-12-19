import { describe, test } from "bun:test";
import { deletionStage } from "../../../../../src/core/things/engine/mutations.ts";
import { validNeedIdsByGroup } from "../../../../../src/core/things/engine/prioritization.ts";
import { dependencyToMap } from "../../../../../src/core/things/engine/stored.ts";
import { ThingSet } from "../../../../../src/core/things/engine/thing-set.ts";
import type { Dependency, Thing } from "../../../../../src/core/things/engine/thing.ts";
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

const pairs = (entries: readonly [Dependency, Thing][]): unknown[] =>
  entries.map(([dependency, thing]) => [dependencyToMap(dependency), refOf(thing)]);

describe("the golden cases of the state of a Thing, from the Dart original", () => {
  test("each state of each Thing is the state of the original", () => {
    expectEveryCase(loadCases("thing-state"), (testCase) => {
      const zone = testCase["zone"] as string;
      const now = inputDate(testCase["now"], zone);
      const end = inputDate(testCase["end"], zone);
      const library = new ThingSet((testCase["things"] as unknown[]).map((map) => inputThing(map, zone)));
      const things = [...library];
      const user = inputUser(testCase["user"], zone);
      const validNeeds = validNeedIdsByGroup((testCase["groups"] as unknown[]).map(inputGroup));
      const available = end.difference(now);
      return things.map((thing) => ({
        blockReason: thing.blockReason(now, end, library),
        blocked: thing.blocked(now, end, library),
        impossibleToDo: thing.impossibleToDo(user.unmetNeeds, validNeeds.get(thing.groupId)),
        impossibleToDoWithoutValidNeeds: thing.impossibleToDo(user.unmetNeeds),
        readyToDo: thing.readyToDo({
          date: now,
          endAvailableTime: end,
          allThings: library,
          unmetNeeds: user.unmetNeeds,
          validNeedIds: validNeeds.get(thing.groupId),
        }),
        notStarted: thing.notStarted(now),
        ongoing: thing.ongoing(now),
        temporallyFinished: thing.temporallyFinished(now),
        fullyFinished: thing.fullyFinished(now),
        deleted: thing.deleted(now),
        nextExecutionDate: encodeDate(thing.nextExecutionDate(now)),
        nextExecutionDateAfterWaitPeriod: encodeDate(thing.nextExecutionDateAfterWaitPeriod(now)),
        nextExecutionAfterLastCompletion: encodeDate(
          thing.lastCompletionDate === null ? null : thing.nextExecutionDateAfterWaitPeriod(thing.lastCompletionDate),
        ),
        completedInTimeFrame:
          thing.hasBeenCompletedAllTheTimesItShouldHaveBeenCompletedInTheTimeFrameOfTheGivenDate(now),
        hasBeenRejectedRecently: thing.hasBeenRejectedRecently(now),
        hasUnfinishedDependency: thing.hasUnfinishedDependency(now, library),
        isThereEnoughTime: thing.isThereEnoughTime(available),
        isThereEnoughTimeNull: thing.isThereEnoughTime(null),
        expectedDuration: thing.expectedDuration,
        urgency: thing.urgency(now),
        importanceComputed: [
          thing.importanceComputed(null),
          ...(["deprioritize", "avoid", "completelyAvoid"] as const).map((type) =>
            thing.importanceComputed(user.avoidedGroups, type),
          ),
        ],
        isRecurrent: thing.isRecurrent,
        isInfinite: thing.isInfinite,
        nameFormatted: thing.nameFormatted,
        lastCompletionDate: encodeDate(thing.lastCompletionDate),
        deadline: encodeDate(thing.deadline),
        endDate: encodeDate(thing.endDate),
        invalidReason: thing.invalidReason(library),
        hasCircularDependencies: thing.hasCircularDependencies(library),
        dependenciesThings: pairs(thing.dependenciesThings(library)),
        dependantsOfThing: (() => {
          const dependants = thing.dependantsOfThing(library);
          return dependants === null ? null : pairs(dependants);
        })(),
        incompatibleDependencies: thing
          .getDependenciesThatAreRequiredToBeFullyFinishedButCannotBeFullyFinished(library)
          .map(([, other]) => refOf(other)),
        blockedDependants: thing
          .getDependantsBlockedBecauseRequireThisThingToBeFullyFinished(library)
          .map(([, other]) => refOf(other)),
        compareForSorting: things.map((other) => Math.sign(thing.compareForSorting(other, now))),
        deletionStage: [
          [0, 0],
          [7, 30],
          [1, 1],
        ].map(([soft = 0, hard = 0]) => deletionStage(thing, soft, hard, now)),
      }));
    });
  });
});
