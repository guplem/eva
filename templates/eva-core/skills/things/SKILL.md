---
name: things
description: Manage the person's Things with the `eva things` command. A Thing is anything to do (a task, a habit, a reminder, an idea, or something to enjoy some day). Use when the person asks what to do now or next, wants to see, add, change, complete, reject or delete a Thing, mentions a Need such as "it rains", or asks what is due soon.
---

# Things

## What a Thing is

- A **Thing** is something to do: a task, a habit, a reminder, an idea, or something to enjoy some day (a film, a trip). Never call every Thing a "task".
- Each Thing is a file `<Name>.thing.md` in the vault. Its description is the body of the file.
- Eva picks the next Thing with a fixed algorithm. It uses importance, finish dates, schedules, repetitions, dependencies and the session. **Ask the command with `eva things next`. Never rank Things by your own judgement.**
- Change a Thing only through the command. It keeps the files valid, and the ids that link them.

## How to call the command

- Run `eva things <command> --json` and read the JSON. Never parse the text output.
- An error goes to stderr as `{"error": {"code": "...", "message": "..."}}`, with an exit code that is not 0.
- `eva things --help` lists every command and option.
- A `<thing>` is the `id` of a Thing, or its vault path. Take it from an earlier result.
- A date without an offset is in the person's time zone, such as `2026-12-31` or `2026-12-31T09:00`.
- A duration has units: `15m`, `1h 30m`, `2d`. A bare number is refused.

## Where a Thing goes

- A Thing of a project goes in the project folder: `--folder Projects/<project folder>`.
- A Thing of a case goes in the case folder.
- Any other Thing goes in `Life/Things/`, the default. Do not pass `--folder` then.
- `eva things move <thing> --to <folder>` moves it. Its id stays.

## The fields

Pass them to `add` and `edit`. `edit` changes only the fields that you pass.

- `--name`: the name. It is also the file name.
- `--description`: what to do, the current step, and notes.
- `--importance`: `negligible`, `desirable`, `mandatory` (the default) or `critical`.
- `--duration-min`, `--duration-max`: how long it takes. The default is 0 to 5 minutes. The minimum must not be longer than the maximum.
- `--start`: not before this moment. Move it forward while the Thing waits for someone.
- `--finish`: the deadline. For a repeating Thing, the end of the repetitions.
- `--repetitions <n> --repetitions-unit <unit>`: how often. Units: `total`, `any-time`, `minute`, `hour`, `day`, `week`, `month`, `year`. Three times a week: `--repetitions 3 --repetitions-unit week`.
- `--wait <n> --wait-unit <unit>`: the pause after each completion. Units: `minute` to `year`.
- `--schedule "mon-fri 09:00-17:00"`: when it can be done. Repeat it for more windows. On `edit`, the windows replace the old ones.
- `--need <need>`: a condition that the Thing needs, such as "At home". Repeat it. `edit --remove-need` removes one.
- `--depends-on <thing>`: do it only after that Thing. `--depends-on-fully <thing>` waits until that Thing has no repetition left. `edit --remove-dependency` removes one.
- `--clear <fields>`: removes `description`, `start`, `finish`, `schedule`, `needs` or `dependencies`.

## Needs

A Need is a condition that the person meets or not at a moment, such as "At home" or "No rain". The vault has one list of Needs: `eva things needs`. Each Need has a name and one sentence.

- **A reason for a rejection is often a Need.** "Not now, it rains" means the Thing needs "No rain". Run `eva things reject <thing> --need "No rain"`. The command adds the Need to the Thing and to the list, and marks it as not met now. Use the spelling of a Need that the list already has. When the Need is new, give it its sentence: `eva things needs edit "No rain" "It does not rain."`.
- `eva things needs add <name> [sentence]`, `needs edit <name> <sentence>` and `needs remove <name>` change the list. `edit` and `remove` refuse a name that the list does not have.

## The session

A session is the time that the person has now. The command picks the active Thing for it.

- `eva things session` shows the session: the time left, the active Thing, the Needs that are not met, the avoided folders.
- `eva things session start <duration>` starts a session and picks a Thing. An active Thing stays active.
- `eva things session change` changes it:
  - `--unmet-need <need>` and `--met-need <need>` (repeat them), or `--clear-unmet-needs` to mark every Need as met.
  - `--avoid-folder <folder>` and `--prefer-folder <folder>`, with `--avoidance <type>`. The type says how the pick treats an avoided folder: `deprioritize` (a little less often), `avoid` (only when nothing else fits) or `completely-avoid` (never).
  - `--minimum-importance <level>`, and `--short-first` or `--no-short-first`.
- `eva things session end` ends it. Add `--not-finished` when the person did not finish the active Thing.

## "What do I do now?"

Use your judgement. Ask nothing that you can know or estimate.

1. **Needs.** Read `eva things needs --json`. Estimate which Needs the person meets now, from what you know: the place, the weather, the hour. Run `eva things session change --clear-unmet-needs`, with `--unmet-need <need>` for each Need that you think is not met.
2. **Session.** Run `eva things session --json`.
   - When `remainingMinutes` is 0, no session runs. Estimate the time that the person has, from the request, the calendar or the hour. Then run `eva things session start <duration> --json`.
   - When a session runs, keep it. Its `active` Thing is the answer, unless it needs a Need that is not met now.
   - When the session has no active Thing, or the active Thing needs a Need that is not met, run `eva things next --json`.
3. **Answer.** List only the Needs that you doubt, and your other assumptions, such as the session length. Keep it short. End with the Thing that the person could work on: its name, and its description when it helps.
4. When the person corrects an assumption, change the session, then run `eva things next --json`. To change the length of the session, run `eva things session start <duration>` again.

When `thing` is null, read `reason`:

- `noSessionTime`: the session has no time left. Start a new one.
- `nothingToDo`: nothing fits now.

When `heldBackByUnmetNeeds` is 1 or more, tell the person how many Things wait for a Need that is not met.

## Each request

| The person wants to              | Run                                                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------- |
| see their Things                 | `eva things list --json`, with `--folder <folder>` or `--state <state>`                     |
| see one Thing in full            | `eva things show <thing> --json`                                                            |
| see the order of the Things      | `eva things sorted --json`, with `--time <duration>` for another time                       |
| add a Thing                      | `eva things add --name <name> [fields] --json`                                              |
| change a Thing                   | `eva things edit <thing> [fields] --json`                                                   |
| mark a Thing as done             | `eva things complete <thing> --json` (`--at <date>` for a past day; `uncomplete` undoes it) |
| say "not now" to a Thing         | `eva things reject <thing> --json`, with a reason as a field, then `eva things next --json` |
| another Thing                    | `eva things next --avoid <thing> --json`                                                    |
| a chosen Thing as the active one | `eva things active --set <thing> --json` (`--clear` stops it)                               |
| delete a Thing                   | `eva things delete <thing> --json` (`restore` brings it back within 30 days)                |
| know what is due soon            | `eva things due-soon --json`                                                                |
| one JSON of everything           | `eva things snapshot`                                                                       |

- **Reject with a reason.** A reason changes the Thing before the rejection. The reasons are `--need`, `--depends-on`, `--depends-on-fully`, `--duration-min`, `--duration-max`, `--start`, `--schedule` and `--importance`. The frequency options are reasons too: `--repetitions`, `--repetitions-unit`, `--wait` and `--wait-unit`.
- "Too often" is a new frequency. The command then counts the Thing as done now.
- A rejected Thing does not come back for 15 minutes.
- **Complete** and **reject** need no confirmation when the person asked for them. Confirm a **delete** first.
- **A long matter with steps** is one Thing for each step. Add each step with `--depends-on` the step before it.
- A completed Thing stays in its folder. Lists hide it. `--state fully-finished` shows it.

## Due soon

`eva things due-soon` lists the Things with a finish that the person must hear about today.

- A Thing shows when its days left are 0, 1, 2, 3, 5, 8, 13, 21 and so on.
- It shows every day after its finish while it is not done.
- It stays hidden until its start day. On its start day, it always shows.

Tell the person about these Things in one short list, the closest first.

## Eva's own Things

These Things are for the person. Eva's own work, such as a message at a set time or a watch, is a Thing of Eva. Add `--eva` to the command, as `eva things --eva add ...`, and follow the `eva-work` skill.

## Errors

| Code              | What to do                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| `thing_not_found` | Run `eva things list --json` to find the right id.                                               |
| `thing_invalid`   | Read the message. Fix the value and try once more.                                               |
| `usage`           | The command or a value is wrong, such as a date or a duration. Fix it. Read `eva things --help`. |
| `no_vault`        | Tell the person that Eva has no vault yet.                                                       |
| any other code    | Tell the person the message. Do not retry a write.                                               |
