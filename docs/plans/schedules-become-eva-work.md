# Plan: schedules become Eva's work (#1417)

The schedules of `.eva/schedules.json` become Things of Eva in `.eva/Things/`. The runner of #1415 turns on, and the `Scheduler` goes. "Eva's work" replaces "Schedules" everywhere the person looks. The milestone decisions are cited as D1 to D19.

## Why

- D13: Eva's own work uses the engine of the Things. One list, "Eva's work", replaces "Schedules".
- D19: "Schedules" and `/schedules` become "Eva's work".
- A person's schedules convert by themselves when Eva updates.

## The parts

1. **Conversion.** A dated vault migration reads `.eva/schedules.json` and the state of the Scheduler, writes one Thing of Eva for each entry, and deletes the old file. Git keeps it.
2. **Runner on.** The core option `evaWork` goes: the runner always runs on the hub. The `Scheduler` and its state file go.
3. **Fixed steps.** A Thing of Eva can send a fixed text and a vault file with no model turn, as a schedule did.
4. **Delivery.** The runner tells the front ends about each run, as the Scheduler did, so Telegram keeps one topic for each Thing of Eva.
5. **Web app.** A page "Eva's work" lists Eva's Things and opens each one in the Thing view of #1412, with the fields that only a Thing of Eva has. The person adds, edits, turns off and deletes one there.
6. **Telegram.** `/evawork` lists Eva's work. `/schedules` still answers with the same list.
7. **Eva.** `eva things --eva` works on Eva's own Things. The `schedule` skill becomes the `eva-work` skill.
8. **Docs** and every text that names "schedules" to the person.

## Gaps

Each gap lists the proposed answer. The fill step confirms or changes it.

1. **The time rule.** How does each schedule rule map to the engine keys?
   - `at` and `days`: `repetitions: 1`, `repetitionsUnit: day`, and a `weeklySchedule` window on those days from `at` to `at` + 60 minutes (the old grace time), capped at 23:59.
   - `every` in hours: `wait: N`, `waitUnit: hour`, `repetitionsUnit: anyTime`, `startDate: from`.
   - `every` in days or weeks: `wait: N × 24 − 2`, `waitUnit: hour`, and a window as for `at` (daily for days, on the weekday of `from` for weeks). The window holds the time of day, so a late run never shifts the next one. `1d` and `1w` become the `at` form.
   - `from` alone: `repetitions: 1`, `repetitionsUnit: total`, `startDate: from`.
   - `until`: `finishDate` at the start of the day after `until`.
   - The state: the slot of the last run becomes a completion, so an entry that already ran does not run again. A `[[done]]` end or a one-off that ran becomes a Thing that is fully finished.
2. **Turned off.** The engine has no "off". Proposal: a header key `enabled: false` that only a Thing of Eva reads, as `model`. The runner skips such a Thing.
3. **Fixed text and file.** Proposal: header keys `text` and `file`, read only for a Thing of Eva. A run sends the text, then the file, then runs the body as the prompt. A Thing with no body sends only. D12 allows one or two fields of outside data; these are steps of Eva's own work, not outside data.
4. **The id of a converted Thing.** Telegram finds the topic of a schedule by its id. Proposal: a new UUID for each Thing, and the migration keeps the old id under the header key `scheduleId`? Or the Thing keeps no link, and the old topics stay as they are.
5. **The setting "Change the schedules".** The stored key `changeSchedules` is a schema. Proposal: keep the key, and give it the title "Change Eva's work". It covers a write in `.eva/Things/` and a shell command `eva things ... --eva`.
6. **Stored names.** Proposal: keep the session source `schedule`, the push kind `schedules` and the message origin `schedule` as internal names. Only their labels change.
7. **The web routes.** Proposal: `#/eva-work` for the list and `#/eva-work/<id>` for one Thing. `#/schedules...` leads to `#/eva-work`.
8. **The API.** Proposal: the `/api/things*` routes take `owner=eva`. A new `POST /api/things/create` and `DELETE` path if the person's Things have none. `/api/schedules` goes.
9. **The Telegram command name.** Telegram allows only lowercase letters, digits and `_`. Proposal: `/evawork`.
10. **The runs list.** The Schedules page showed the last 20 runs with their chats. Proposal: drop it. The Thing view shows the completions.
11. **A late one-off.** The Scheduler added a line "This comes late". Proposal: drop it: the owner accepts a run up to one interval late, and the runner runs a missed one-off at the next round.

## Done when

- After the update, each schedule appears in "Eva's work" and runs at its time with the same steps.
- A quiet check stays quiet, and `[[done]]` still ends its Thing.
- The person creates, edits, turns off and deletes a Thing of Eva from the web app and by asking Eva.
- Nothing in Eva names "schedules" to the person.

## Decisions

Three sub-agents checked each gap (two mid-tier, one top-tier). The top-tier one ran the real engine with a round every 10 minutes, runs of 4 to 50 minutes and a daylight-saving change. The owner is away, so each decision follows D1 to D19 and the code.

1. **The time rule.**
   - The engine counts a window only strictly between its start and its end, in whole minutes. So a window starts one minute before `at`.
   - `at` and `days`, and every N days or weeks: `wait: N × 24 − 2`, `waitUnit: hour`, `repetitions: 1`, `repetitionsUnit: anyTime`. A window from `at` − 1 minute to `at` + 60 minutes (the old grace time) holds the time of day, on the given days (every day for days, the weekday of `from` for weeks). `at` and `days` count as N = 1. A window that crosses midnight splits in two: the end of the day, and the start of the next day. The 22-hour wait blocks a second run.
   - Every N hours: `wait: N × 60 − 5`, `waitUnit: minute`, no window. An hour count that makes whole days takes the day form.
   - `from` of an interval: `startDate`. `from` alone (a one-off): `repetitions: 1`, `repetitionsUnit: total`, `startDate: from`.
   - `until`: `finishDate` at the start of the day after it.
   - The runner records a completion at the start of its run, not at its end. Else each run of an hourly Thing drifts by its own length.
   - The state: the last slot that ran becomes a completion, so an entry that already ran does not run again. A `[[done]]` end sets `finishDate` to its slot. A one-off that ran gets its one completion. With no state file (the hub moved), the latest slot before now counts as run, as the old Scheduler skipped a due slot after a lost state.
   - Accepted risks: an interval setting over 60 minutes can miss a window. A Thing that repeats every few days starts a new cycle after a whole missed day.
2. **Turned off:** a header key `enabled: false`, read only for a Thing of Eva, as `model`. The runner skips it. A delete (`deletionDate`) is no "off": Eva erases a deleted Thing after 30 days.
3. **Fixed text and file:** header keys `text` and `file`, read only for a Thing of Eva. A run sends the text, then the file, then runs the body as the prompt. A Thing with no body only sends, with no model turn ("Code before AI"). These are Eva's own steps, not outside data, so D12 does not apply.
4. **The id:** a converted Thing keeps the schedule id as its id. No code needs a UUID, and the import of #1416 keeps outside ids too. So the Telegram topic of each schedule, the alert key and an old link still work.
5. **The setting:** `changeSchedules` stays: a renamed setting key needs the owner, and D19 names only the page and the command. Its title becomes "Change Eva's work". It covers a write in `.eva/Things/` and an `eva things ... --eva` command.
6. **Stored names:** the session source `schedule`, the push kind `schedules` and the message origin `schedule` stay as internal names. Only their labels change. The names of `.eva/schedules.json` go with the new vault migration, as the stored-name check allows.
7. **The web routes:** `#/eva-work` and `#/eva-work/<id>`. `schedules` joins the map of renamed names of #940, so `#/schedules...` and a stored menu choice lead to the new page.
8. **The API:** `/api/things*` takes `owner=eva`. `POST /api/things/change` already creates and deletes. `/api/schedules` goes.
9. **Telegram:** `/evawork`. `/schedules` stays a hidden name of the same command, as `start` is.
10. **The runs list** goes. The Thing view lists the completions.
11. **The late line** goes with the Scheduler.
12. **Delivery:** the runner tells listeners when a run starts and when it ends with something to tell, as the Scheduler did. Telegram keeps one topic for each Thing of Eva.
13. **A satellite** that updates before the hub shows an empty "Eva's work" until the hub converts the file. Only the hub runs Eva's work, so nothing is lost.
