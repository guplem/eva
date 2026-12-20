# Thing files

A Thing is a task of Eva's task system. This page describes the files that hold the Things, the Needs and the session. The code is in `src/core/things/`. Every operation goes through `ThingsService` (`things-service.ts`), and every change through the engine (`src/core/things/engine/`).

## Where the files are

| Owner      | Things                                                            | Needs and session                                |
| ---------- | ----------------------------------------------------------------- | ------------------------------------------------ |
| The person | Any folder of the vault, outside `.eva/`. Default: `Life/Things/` | `Life/Things/Needs.md`, `Life/Things/Session.md` |
| Eva        | `.eva/Things/`                                                    | `.eva/Things/Needs.md`, `.eva/Things/Session.md` |

- A Thing of a project lives in the project folder. A Thing of a case lives in the case folder. Any other Thing lives in `Life/Things/`.
- The scan skips the clones in `Projects/*/repos/`, `node_modules` and links. For the person, it also skips each folder whose name starts with a dot, such as `.eva` and `.git`.
- The scan reads at most 5,000 files, and at most 64 KiB of each one. Past 5,000, the list of broken files names the first file left out.
- Eva never puts a Thing in a folder that the scan skips, in a link, or in a folder whose name Windows refuses.
- Eva makes `Life/Things/` when she first writes there.

## A Thing: `<Name>.thing.md`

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
  - thingId: 6f1d3e2a-0c1b-4f7e-8a8d-2b9e7d1c4a50
    completionCriteria: temporallyFinished
weeklySchedule:
  - timeFrame: { start: "09:00", end: "13:00" }
    monday: true
    friday: true
completionDates:
  - 2026-12-18T10:12:00+01:00
lastRejection: 2026-12-19T12:00:00+01:00
updateDate: 2026-12-19T14:00:00+01:00
---

The description, in Markdown.
```

- **The name** is the file name without `.thing.md`. When a file name cannot hold the name, such as `Pay A/B`, the header also holds `name`, and it wins. When the name is taken in the folder, Eva adds ` (2)`, ` (3)` and so on. A name that Windows keeps for a device, such as `CON`, gets a `_` in front.
- **The description** is the body.
- **The group** of the original is the folder: the project folder or the case folder above the file, else the folder of the file. The person avoids a group by its folder path, such as `Projects/2026-01-01-0000-garden`.
- **The id** is a UUID, or the id of a converted schedule, such as `morning`. A Thing copied from the outside Things app keeps the id that it had there. A dependency and the session name a Thing by its id, so a move or a rename breaks nothing. A file with no id reads with a provisional id, `path:` and its vault path. Eva writes a real id before she changes the file or refers to it. A dependency on the provisional id then follows the file to its real id. Any header id text is valid, except text that starts with `path:`. When two files hold one id, one keeps it and the other gets a new id on its next write. The copy is the file with a copy name, such as ` (2)` or ` copy` at its end, else the file with the longer path.
- **Every key is optional.** A missing key takes the default of the original. Eva writes the core keys (`id`, `importance`, the durations, the repetitions and the wait) and each key that is set. She keeps each key that she does not know, its order and its comments. Outside data, such as a calendar event, goes under one key of its own.

| Key                                                                                                | Value                                                                                                                               |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `importance`                                                                                       | `negligible`, `desirable`, `mandatory` or `critical`, or a number from 0 to 1                                                       |
| `durationMin`, `durationMax`                                                                       | A text with units: `d`, `h`, `m`, `s`, `ms`, `us`, such as `1h 30m`. A bare number is refused                                       |
| `repetitions`, `wait`                                                                              | A whole number                                                                                                                      |
| `repetitionsUnit`, `waitUnit`                                                                      | `minute`, `hour`, `day`, `week`, `month`, `year`, `total` or `anyTime`                                                              |
| `startDate`, `finishDate`, `lastRejection`, `deletionDate`, `updateDate`, `lastUpdateOfDependants` | A date. See below                                                                                                                   |
| `completionDates`                                                                                  | A list of dates                                                                                                                     |
| `needs`                                                                                            | A list of Need names                                                                                                                |
| `dependencies`                                                                                     | A list of `thingId` and `completionCriteria` (`temporallyFinished`, the default, or `fullyFinished`). A bare id is a dependency too |
| `weeklySchedule`                                                                                   | A list of `timeFrame` (`start` and `end`, `HH:MM`) and the days that are `true`                                                     |

**Dates.** Eva writes a date in the person's time zone, with its offset, such as `2026-12-20T09:00:00+01:00`. She writes the fraction of a second only when it is not zero. A date with no offset, such as `2026-12-20 09:00`, is in the person's time zone. A day with no time, such as `2026-12-31`, is the start of that day. The person's time zone is the `timeZone` setting.

Eva also reads the stored form of the original: an integer for an enum, a UTC date, and a date as a number of milliseconds since 1970.

Eva refuses a change that she could not read back, such as an importance of 5, or a file larger than 64 KiB. The file then stays as it was.

**A completed Thing stays where it is.** Lists hide a fully finished Thing and a deleted Thing by default. Eva erases a Thing 30 days after its delete, as the original does, and removes the dependencies on it first. Git keeps the file. Unlike the original, Eva never deletes a finished Thing by herself.

**A broken file** never stops the other Things. The list shows it with the reason, for the person to fix. A dependency on a broken file counts as done, as a missing Thing does.

## The calendar event: `calendar`

A Thing of the person with less than 24 hours between its start and its finish gets an event in Eva's own Google Calendar. The header keeps the event under one key:

```yaml
calendar:
  eventId: 3k8v0f2m1q9c7r5t
  etag: '"3462901823140000"'
```

- Only Eva writes this key. A write of it changes no `updateDate`: it is outside data, not a change of the Thing.
- Google gives a new `etag` at each change of the event. A new `etag` tells Eva that a person edited the event.
- Eva removes the key when the Thing loses its event: when it is completed or deleted, or its window becomes a day or longer.
- `.eva/things-calendar.json` holds the ID of Eva's calendar and the Google account that owns it.

## A Thing of Eva

A Thing in `.eva/Things/` is work that Eva does by herself. The body is the prompt of its run. The time rule is the engine's own keys, such as `repetitions`, `wait`, `weeklySchedule`, `startDate` and `finishDate`. Four more keys are optional, and only a Thing of Eva reads them:

```yaml
model: haiku
enabled: false
text: Drink water.
file: Projects/2025-03-02-1015-example-app/checklist.md
```

- `model` picks the model of the run: `haiku`, `sonnet` or `opus`. Any other value gives the default model of new chats.
- `enabled: false` turns the Thing off. The runner skips it. Without the key, or with `true`, the Thing is on.
- `text` is a fixed message that Eva sends with no model turn.
- `file` is a vault path that Eva sends as a file. It is never a path in `.eva/scratch/`.
- `standard` marks a body that came from a prompt that ships with Eva. The only one is `morning-briefing`. The body is still the whole prompt. The template alignment brings each new standard text into the body. When the person changed the body, it asks first. Eva ignores a name that she does not know.
- A run sends the text, then the file, then runs the body as the prompt. A Thing with no body only sends.
- Eva adds a completion when a run starts, with the time of the start. So a run that stops halfway, such as in a restart of Eva, does not run again. A run that answers `[[done]]` completes the Thing for good. Eva sets its finish date to now. For a Thing with a total of repetitions, she sets the total to its completions. A run that answers `[[quiet]]` has nothing to tell, and sends no message.
- A run that fails loses its completion. It waits for the next round, and the person gets an alert.
- A schedule of an older Eva became a Thing of Eva with the same id. Its time rule became the keys `repetitions`, `wait`, `weeklySchedule`, `startDate` and `finishDate`, and its last run became a completion.
- Each vault gets the standard morning briefing, `.eva/Things/Morning briefing.thing.md`, with the id `morning` and `standard: morning-briefing`. It runs every day at 06:30. Its body holds the standard prompt. A Thing of Eva that already had the id `morning` kept its time and its other keys. In 7.0.0 its body went (git keeps it). Later, the body got the standard prompt, with the person's additions below it under "The person adds:". The vault upgrade offers to bring the old prompt back.

## The Needs: `Needs.md`

A Need is a condition that the person meets or not at a moment, such as "At home". The list is personal: one for the person, one for Eva.

```markdown
# Needs

- **At home**: I am at home.
- **No rain**: It does not rain.
```

- Each list item is one Need: its name, then one sentence. A name has no `:` or `*`. Eva keeps every other line, such as notes and headings, when she changes the list.
- A Thing names a Need by its name. Eva matches a name without case, spaces or accents, and uses the spelling of the list.
- A Need that a Thing names, and that the list does not have, joins the list with no sentence. A rejection "because it rains" adds the Need to the Thing, and marks it as not met.
- A Need that the list does not have never holds a Thing back. So a Need renamed in the list no longer matches the Things that name the old name.

## The session: `Session.md`

A YAML header only. Every key is optional.

| Key                         | Value                                                                        |
| --------------------------- | ---------------------------------------------------------------------------- |
| `activeThing`               | The id of the active Thing                                                   |
| `activeThingSetDate`        | When it became active                                                        |
| `sessionStart`              | When the session started                                                     |
| `sessionDuration`           | Its length, such as `1h`. `0m` ends it                                       |
| `unmetNeeds`                | The names of the Needs that are not met now                                  |
| `avoidedGroups`             | The folders whose Things the person avoids                                   |
| `groupAvoidanceType`        | `deprioritize` (the default), `avoid` or `completelyAvoid`                   |
| `minimumImportanceRequired` | A number from 0 to 1. A Thing below it is never picked                       |
| `startSessionWithShortTask` | `true` (the default) or `false`: the first Thing of a session is a short one |

A field that Eva cannot read takes its default, and the session reports it. Eva keeps the text below the header. When she cannot read the header, she writes a new header above the old text.

As in the app, a new session keeps the active Thing. With none, Eva picks one. At the end of a session, Eva clears the active Thing only when the person says that it is not finished.

`eva things` and the home page of the web app change the session with the same service, so both see one session.

## The command

`eva things` does every operation on the person's Things, with the same service. `eva things --help` lists its commands. Eva's `things` skill teaches her to use it. With `--json`, each command prints JSON, and the skill reads it. So the names in the JSON are a sent format: change them only as a breaking change.

`eva things due-soon` lists the Things that the person must hear about today. A Thing shows when the calendar days from today to its finish day are a Fibonacci number: 0, 1, 2, 3, 5, 8, 13 and so on, with no upper limit. It shows every day after its finish while it is not done. It stays hidden until its start day. On its start day, it always shows. It never shows a fully finished Thing, a deleted Thing, or a Thing with no finish. For a repeating Thing, the finish is the end of its repetitions: once it passes, the Thing is fully finished and no longer shows.

## The move from the outside Things app

Eva's `things-migration` skill moves a person from the outside Things app (the `things` program) and Google Tasks to Thing files. It asks before each change, and never changes the outside app: it stays as the backup. The skill saves the JSON of the outside program in `.eva/scratch/things-migration/`, and two commands read it. The code is in `src/core/things/outside-import.ts`.

`eva things import <list-file>` reads `things list --state all --json`, and writes one Thing file for each Thing:

- `--folder <group>=<folder>` puts the Things of a group in a folder. The group is its id or its name. Any other group goes to `Life/Things/`.
- Each file keeps the id of its source Thing. So a dependency and the active Thing need no change, and a second run skips each Thing that the vault has.
- It skips a deleted Thing. A dependency on it counts as done, as in the original.
- Each Need joins the personal list by its name. The unmet Needs of every group become one list.
- `--settings <file>` (`things settings --json`) and `--active <file>` (`things active --json`) replace the session: its start and length, the unmet Needs, the avoided groups as their folders, the other settings, and the active Thing.
- A folder that the scan skips, such as `.eva/` or a clone, stops the run before any write, also a dry run.
- A Thing that Eva cannot write is in `failed`, and the command exits with an error. A next run tries it again.
- `--dry-run` writes nothing, and lists each group with its folder and its number of Things. `warnings` names each avoided group that shares its folder with another group: Eva then avoids both.

`eva things import-check <next-file>` reads `things next --json`. It asks Eva's engine for the next Thing with the same available time, and writes nothing. `same` says whether both engines picked the same Thing, or both picked none. Add `--session-start` when the outside call had it.
