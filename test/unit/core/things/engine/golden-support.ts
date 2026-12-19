/**
 * Reads the golden cases that the Dart original wrote (`tools/things-golden/`), and turns their inputs into the
 * values of the TypeScript copy.
 */
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NeedDefinition, ThingGroup } from "../../../../../src/core/things/engine/models.ts";
import { thingFromMap, thingsUserFromMap } from "../../../../../src/core/things/engine/stored.ts";
import type { Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ThingsUser } from "../../../../../src/core/things/engine/user.ts";
import { parseStoredDate, type ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

export type Case = Record<string, unknown> & { readonly expected: unknown };

const folder = join(import.meta.dir, "../../../../fixtures/things-golden");

export function loadCases(name: string): Case[] {
  return JSON.parse(readFileSync(join(folder, `${name}.json`), "utf8")) as Case[];
}

/** A date of an answer, as the generator writes it: its instant in microseconds and its offset in minutes. */
export const encodeDate = (date: ZonedDate | null | undefined): string | null =>
  date === null || date === undefined
    ? null
    : `${String(date.microsecondsSinceEpoch)} ${String(Math.trunc(date.timeZoneOffsetMinutes))}`;

/** A date of an input in the zone of the case. */
export function inputDate(value: unknown, zone: string): ZonedDate {
  return parseStoredDate(value as string).inZone(zone);
}

export function optionalInputDate(value: unknown, zone: string): ZonedDate | null {
  return value === null || value === undefined ? null : inputDate(value, zone);
}

export function inputThing(map: unknown, zone: string): Thing {
  return thingFromMap(map).withDates((date) => date.inZone(zone));
}

export function inputUser(map: unknown, zone: string): ThingsUser {
  const user = thingsUserFromMap(map);
  const place = (date: ZonedDate | null): ZonedDate | null => (date === null ? null : date.inZone(zone));
  return new ThingsUser({
    ...fieldsOf(user),
    sessionStart: place(user.sessionStart),
    activeThingSetDate: place(user.activeThingSetDate),
  });
}

function fieldsOf(user: ThingsUser): ConstructorParameters<typeof ThingsUser>[0] {
  return {
    id: user.id,
    activeThing: user.activeThing,
    activeThingGroup: user.activeThingGroup,
    sessionDuration: user.sessionDuration,
    avoidedGroups: user.avoidedGroups,
    daysUntilAutomaticDeletionOfFinalizedThings: user.daysUntilAutomaticDeletionOfFinalizedThings,
    daysUntilPermanentDeletionOfDeletedThings: user.daysUntilPermanentDeletionOfDeletedThings,
    unmetNeeds: user.unmetNeeds,
    groupAvoidanceType: user.groupAvoidanceType,
    minimumImportanceRequired: user.minimumImportanceRequired,
    startSessionWithShortTask: user.startSessionWithShortTask,
  };
}

export function inputGroup(map: unknown): ThingGroup {
  const group = map as { id: string | null; needs: { id: string; name: string }[] };
  return new ThingGroup(
    group.id,
    group.needs.map((need) => new NeedDefinition(need.name, need.id)),
  );
}

export const refOf = (thing: Thing): string => `${thing.groupId}/${String(thing.id)}`;

/**
 * The value as JSON would write it, with a missing value left out. JSON writes -0 as 0, and NaN and the infinities
 * as null, so they become texts on both sides: Dart tells -0 from 0, and a null answer must not hide a NaN.
 */
export const asJson = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value ?? null, (_key, item: unknown) =>
      Object.is(item, -0) ? "-0" : typeof item === "number" && !Number.isFinite(item) ? String(item) : item,
    ),
  ) as unknown;

/**
 * Runs every case and fails with the first mismatches, each with its index and the case. One test per file keeps
 * the run fast: thousands of tests would cost more than the checks.
 */
export function expectEveryCase(cases: readonly Case[], run: (testCase: Case) => unknown): void {
  expect(cases.length).toBeGreaterThan(0);
  const mismatches: string[] = [];
  cases.forEach((testCase, index) => {
    let actual: unknown;
    try {
      actual = asJson(run(testCase));
    } catch (error) {
      actual = `threw ${String(error)}`;
    }
    if (!Bun.deepEquals(actual, asJson(testCase.expected))) {
      if (mismatches.length < 5) {
        mismatches.push(
          `case ${String(index)}: ${JSON.stringify(diff(actual, asJson(testCase.expected)))}\ninput: ${JSON.stringify({ ...testCase, expected: undefined }).slice(0, 3000)}`,
        );
      } else mismatches.push("");
    }
  });
  expect(
    mismatches.length === 0
      ? ""
      : `${String(mismatches.length)} of ${String(cases.length)} cases differ.\n${mismatches.slice(0, 5).join("\n\n")}`,
  ).toBe("");
}

/** The parts of [actual] that differ from [expected]: the keys of an object, or the whole value. */
function diff(actual: unknown, expected: unknown): unknown {
  if (
    typeof actual === "object" &&
    typeof expected === "object" &&
    actual !== null &&
    expected !== null &&
    !Array.isArray(expected)
  ) {
    const result: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(actual), ...Object.keys(expected)])) {
      const a = (actual as Record<string, unknown>)[key];
      const e = (expected as Record<string, unknown>)[key];
      if (!Bun.deepEquals(a, e)) result[key] = diff(a, e);
    }
    return result;
  }
  if (Array.isArray(actual) && Array.isArray(expected) && actual.length === expected.length) {
    return actual.map((item, index) => (Bun.deepEquals(item, expected[index]) ? "=" : diff(item, expected[index])));
  }
  return { actual, expected };
}
