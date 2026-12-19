# Plan: the Things engine in TypeScript (#1409)

## Goal

Copy the engine of `things_core` (`guplem/Things`, `packages/things_core/`) to TypeScript, with the same answer for every case. Golden cases from the Dart original prove it (D2). The owner authorizes the copy (D3).

## Steps

1. A Dart program in `tools/things-golden/` depends on `things_core` at a pinned commit. It builds cases from a fixed seed, runs the original, and writes the inputs and the answers to JSON files in `test/fixtures/things-golden/`.
2. A test in `test/unit/core/things/engine/` reads each case, runs the TypeScript engine, and compares the answer. It fails first (red).
3. The engine in `src/core/things/engine/`: models, dates, state, lookup, prioritization, mutations. Pure: no file, no network, no clock.
4. The tests of the original, ported to Bun tests, for the parts that Eva copies.
5. A short text, `tools/things-golden/README.md`, says how to build the cases again.

## Gaps

Each gap has a proposed answer. The sub-agents check them.

1. **Folder and shape.** Proposed: `src/core/things/engine/`, one file per part of the original. Plain readonly data (`Thing`, `ThingUser`, `Dependency`, ...) and plain functions with the method names of the original (`readyToDo(thing, {...})`). The "FS" suffix goes: it means Firestore. Field names stay.
2. **Dates with a zone.** The original reads the day, the hour and the weekday of each date in the zone of the date (`TZDateTime` in the CLI). Proposed: a small immutable `ZonedDate` (epoch microseconds and an IANA zone), with fields from `Intl.DateTimeFormat`, and `atSameZone` and `copyWithSameZone` copied step by step. Microseconds, because Dart keeps them (`lastMomentOfWeek` is `23:59:59.999999`). No new dependency.
3. **Sets, maps and sort.** Dart sets and maps of Things use value equality and keep insertion order. Proposed: key each Thing by its stored form, and keep insertion order with a `Map`. Dart's `List.sort` is not stable above 32 items: copy its algorithm, so that ties fall the same way.
4. **The golden cases.** Proposed: zones `UTC`, `Europe/Madrid`, `America/New_York`, `Australia/Sydney`, `Asia/Kolkata`; dates from 2024 to 2027, also around each daylight-saving change. Each date of an answer is written as its UTC text and its offset, so the test checks the zone too. Several hundred cases per function group. CI never runs Dart.
5. **Scope.** Copy the Thing, the session fields of the user (not the theme, the profile or the calendar start), `NeedDefinition`, a minimal group (`id` and Needs) for `validNeedIdsByGroup` and `reconcileNeeds`, `thingFromStored`, `CoreLog`. Leave out `UserDirectory`, `GroupMembership`, `GroupMutations`, `GroupDeletion`, `FirestoreDocument.path`. `reconcileNeeds` makes new ids: it takes the id maker as an argument, with `crypto.randomUUID` as the default.
6. **Ported tests.** Port each test file of the original whose subject Eva copies. Skip `user_directory`, `group_membership`, `group_mutations`, `group_deletion`, `firestore_rules_keys`.
7. **Checks.** The case files are large. Proposed: write them already formatted by Prettier's JSON rules, so `format:check` passes, and keep each test file under the time limit.

## Decisions

- **Folder and shape:** `src/core/things/engine/`. Classes that mirror the Dart classes (`Thing`, `ThingsUser`, `WeekSchedule`, ...), with the method and field names of the original, so each line maps to the original. The "FS" suffix goes. Functions for `Prioritization`, `ThingMutations` and `UserMutations`.
- **Dates:** `ZonedDate`, with microseconds and offsets from `Intl`. Only the `TZDateTime` path of the original: Eva always works in a named zone.
- **Sets:** `ThingSet` keys each Thing by its value (sets inside it without order, the zone of each date with it) and keeps insertion order. `getSchedule` and `getSorted` change the set that they get, as in the original. `dartSort` copies Dart's sort.
- **Golden cases:** nine zones, also Lord Howe (30-minute change), Santiago and Havana (change at midnight) and Chatham (+12:45). Dates stay before 2037: the Dart zone data has no changes after it. One case per line; the folder is in `.prettierignore`. `zones.json` checks that both zone data sets agree.
- **Scope:** as proposed. Ids that the original makes at random (a new Need, a weekly window without id) come from an argument or `crypto.randomUUID`. A stored date without an offset reads as UTC: Eva never uses the zone of a machine. A caller that needs another rule passes its own reader.
- **Ported tests:** as proposed. Also skip `device_zone_reading_test.dart`: it tests the plain local-date path.
- **Checks:** the Dart program lives in `tools/things-golden/`, with `pubspec.lock` and an exact `timezone` version.
- **Asserts:** the original checks that a lookup comes from the set that the caller passes, with a Dart `assert` (only in tests and debug builds). The copy always throws there: a wrong lookup is a mistake of the caller.
- **Known small differences, accepted:** Dart's case tables are older than JavaScript's, so a few rare first letters (such as U+0261 or Greek letters with iota subscript) capitalize differently in a display name. A malformed stored value that Dart reads by `toString` (a list as a name, `1.0` as "1.0") reads differently or fails.
