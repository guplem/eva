# Plan: Things as `.thing.md` files (#1410)

The engine of #1409 works on values in memory. This change stores Things, the personal Needs and the session as files in the vault. One service in the core does every operation through the engine.

## Parts

- `src/core/things/thing-file.ts`: the file format. It reads a `.thing.md` text into the stored map of the engine, and writes the stored fields that a mutation returns back into the header. It keeps every key that it does not know, and the comments.
- `src/core/things/thing-scan.ts`: finds the `.thing.md` files of an owner, reads each one tolerantly, and reports each broken file with its reason.
- `src/core/things/needs-file.ts`: the personal list of Needs.
- `src/core/things/session-file.ts`: the session of an owner.
- `src/core/things/things-service.ts`: every operation. Each one reads the files again, calls the engine, and writes the result.
- `docs/things-files.md`: the file format, for people and for the later issues.

## The file format

```markdown
---
id: 0b5c0a52-6a1e-4c2a-9a55-2f0c3b8c8e11
importance: mandatory
durationMin: 15m
durationMax: 1h
repetitions: 1
repetitionsUnit: week
wait: 2
waitUnit: day
startDate: 2026-12-20T09:00:00+01:00
finishDate: 2026-12-31
needs: [At home]
dependencies:
  - thingId: 6f1d...
    completionCriteria: temporallyFinished
weeklySchedule:
  - timeFrame: { start: "09:00", end: "13:00" }
    monday: true
    friday: true
completionDates: [2026-12-18T10:12:00+01:00]
---

The description, in Markdown.
```

## Decisions

Each decision cites the fixed decisions of the milestone (D1 to D19) or the issue.

1. **Name and description.** The file name without `.thing.md` is the name. The body is the description (issue). A rename of the Thing renames the file. A new file name replaces the characters that a file name cannot hold. When the name is taken in the folder, Eva adds " (2)", " (3)", and so on.
2. **Header keys** are the stored field names of the original (D2). Values take a readable form: a date is ISO 8601 with its offset, in the person's zone; a duration is a text such as `1h 30m`; an enum is its name; importance is a level name when it is exactly one, else a number. Eva also reads the stored form of the original: integers for enums and UTC dates. A date with no offset is in the person's zone. A date with no time is the start of that day.
3. **Eva writes only what is not the default,** except the core fields that a person edits most: `id`, `importance`, `durationMin`, `durationMax`, `repetitions`, `repetitionsUnit`, `wait` and `waitUnit`. A hand-written file with only a name is a valid Thing.
4. **Eva keeps unknown header keys,** their order and their comments. Later issues put outside data there (D11, D12).
5. **The id.** The header holds a stable id, a UUID (issue). A file with no id reads with a provisional id from its path. Eva writes a real id into the file before she changes it or refers to it: a dependency or the active Thing. So a hand-written file needs no id, and a scan never writes.
6. **The group** is the folder that takes the place of the group (D4): the project folder (`Projects/<id>`) or the case folder for a file inside one, else the folder that holds the file, such as `Life/Things`. The case folders come from the life places setting.
7. **A dependency names a Thing by its id only.** Eva finds its group on each read, so a move or a rename breaks nothing (issue). `dependantThingId` is the id of the file itself, so it is not stored.
8. **Needs are personal** (D5). The list lives in `Life/Things/Needs.md`: one item for each Need, `- **Name**: sentence.`. The name is the Need id for the engine. Each group gets the same list of valid Needs, and the same unmet Needs. A Thing names a Need by its name. Eva matches a name as the original does: without case, spaces or accents. A rejection that adds a Need that the list does not have adds it to the list, with an empty sentence.
9. **The session** lives in the vault (D8), in `Life/Things/Session.md`: a YAML header only. It holds the active Thing (its id), the session start and length, the unmet Needs (names), the avoided folders and the other settings of the original. It stores no group of the active Thing: Eva finds it from the id.
10. **Owners** (D13). The service takes an owner. The person's Things are every `.thing.md` in the vault except `.eva/`. Eva's Things, Needs and session live in `.eva/Things/`.
11. **The scan** skips each folder whose name starts with a dot (`.eva`, `.git`, `.obsidian`), the clones in `Projects/*/repos/`, `node_modules`, and links. It reads at most 64 KiB of each file, and at most 5,000 files.
12. **A broken file** is listed as not valid, with the reason. Two files with one id: the first by path wins, the other is not valid.
13. **Completed Things stay where they are** (D9). Lists hide a fully finished Thing and a deleted Thing by default.
14. **Clean-up.** As in the original, Eva erases a Thing 30 days after its soft delete, and removes the dependencies on it. She never soft deletes a completed Thing (D9). The erase deletes the file. Git keeps it.
15. **Time zone.** The person's time zone setting, else the zone of the machine. Every date that the engine gets is in that zone.
16. **No copy in memory.** Each operation reads the files again (issue notes).
17. **Not wired yet.** No front end calls the service in this issue. #1411 adds the command, and the later issues use the same service.
18. **`Life/Things/`** is made when Eva first writes there (issue).

## Gaps

- G1: the readable value forms (decision 2), and how strict the read is.
- G2: where the Needs list and the session live (decisions 8, 9 and 10).
- G3: the id of a hand-written file with no id (decision 5).
- G4: the group of a Thing deep inside a project folder (decision 6).
- G5: the clean-up (decision 14): when it runs, and whether it deletes the file.

## Answers to the gaps

Three sub-agents (two Sonnet, one Opus) checked the gaps. The answers:

- G1: a duration needs a unit. A bare number is refused, because `15` could be minutes or the microseconds of the original. Dates keep their milliseconds. Eva reads the header with the core schema of `yaml`, so a date stays text, and edits it with `parseDocument`, as `project-file.ts` does. When the safe file name differs from the name, the header also holds `name`, and it wins.
- G2: the Needs list and the session stay in `Life/Things/` (D5, D8). The vault template and its map change in a later issue (issue text). `Life/Things/` is no life place: Eva never warns that it is missing. Eva's files live in `.eva/Things/`.
- G3: a provisional id is `path:` and the vault path with forward slashes. A header id with that prefix is refused. When two files hold one id, the one with the shorter path keeps it (a copy such as `X (2).thing.md` is longer), and the other gets a provisional id and a new UUID on its next write. The scan sorts the files, so the engine sees the same order on Windows and Linux. Every operation is synchronous, so two front ends of one instance never write at once.
- G4: the group is the vault path of the nearest project folder or case folder above the file, else the folder of the file. Case folders come from the life places setting.
- G5: the clean-up is a write, so it never runs during a scan. It runs at the start of each operation that writes. It erases a Thing 30 days after its soft delete, writes the dependants first, then deletes the file. It skips the 7-day soft delete of a finished Thing (D9).
- Needs: Eva rewrites each Need name of a Thing to its spelling in the list before the engine sees it, because the engine matches exactly. Both maps get every group. A Need renamed in the list no longer matches the Things that name the old name: the docs say so.
- A dependency on a broken file counts as done for the engine, as a missing Thing does. The list of broken files shows the cause.
