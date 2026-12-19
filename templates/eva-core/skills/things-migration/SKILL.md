---
name: things-migration
description: Move the person from the outside Things app and Google Tasks to Things inside Eva, and ask before each change. Use when the person asks to move, migrate or import their tasks, Things or Google Tasks into Eva.
---

# Move to Things inside Eva

The person used the outside Things app (the `things` program), and maybe Google Tasks. Eva now keeps every Thing as a file in the vault. This skill copies them, checks the copy, and cleans up.

## Rules

- **Never change anything in the outside app.** It stays as the backup. Run only these `things` commands: `whoami`, `list`, `settings` (with no option), `active` (with no option), `next` (with no `--set-active`) and `logout`.
- **Ask before each change** that this skill names: the folders, Google Tasks, the personal rules. Ask each question once, in plain words, with your proposal. No technical words for the person.
- **When a step fails, stop.** Tell the person what is done and what is not. A next run of this skill is safe: it creates no second copy.
- Run each `things` command with `--config-dir "$EVA_HOME/things" --tz <zone> --json`. `<zone>` is the person's time zone setting. The two engines must read the times in the same zone.
- Save the output of the outside program in `.eva/scratch/things-migration/`. Write it again on each run.

## 1. Read the outside app

1. Run `things whoami --config-dir "$EVA_HOME/things" --json`. When the program is missing or not logged in:
   - When the folder `.eva/skills/things` does not exist, the person has nothing in the outside app. Go to step 5.
   - When it exists, the person used the outside app, but Eva cannot reach it now. Tell the person, and ask whether the outside app has Things to move. When it has, stop: the person must log in again first. When it has not, remove the folder `.eva/skills/things`, and go to step 5.
2. Save the Things, the settings and the active Thing:
   - `things list --state all ... > .eva/scratch/things-migration/list.json`
   - `things settings ... > .eva/scratch/things-migration/settings.json`
   - `things active ... > .eva/scratch/things-migration/active.json`

## 2. Propose the folders, and ask once

1. Run `eva things import .eva/scratch/things-migration/list.json --settings .eva/scratch/things-migration/settings.json --dry-run --json`. It lists each group of the outside app with its number of Things, and `warnings`.
2. Propose a folder of the vault for each group:
   - A group of a project goes to its project folder (`Projects/<project folder>`).
   - A group of a case goes to its case folder.
   - Any other group goes to `Life/Things`, the default.
   - A group that the person avoids gets a folder of its own, such as `Life/Things/<group name>`. Eva avoids a whole folder, so a shared folder makes her avoid the other group too. A warning names each such group.
3. Ask the person once, with one line for each group: its name, its number of Things, and the folder. Wait for the answer. Change the folders as the person says.

## 3. Copy the Things

Run the import with a `--folder <group id>=<folder>` for each group that does not go to `Life/Things`:

- Pass `--settings` and `--active` only on the first run: when the dry run shows no Thing that the vault has already. They replace Eva's session. On a later run, the person may use Eva's session already.

```
eva things import .eva/scratch/things-migration/list.json --folder <group id>=<folder> --settings .eva/scratch/things-migration/settings.json --active .eva/scratch/things-migration/active.json --json
```

- Each file keeps the id of its source Thing. A Thing that the vault has already is skipped. A deleted Thing is skipped: it stays in the outside app.
- On the first run, the session of the outside app comes along: its time, the active Thing, the avoided groups, the Needs that are not met, and the settings.
- When `failed` is not empty, tell the person which Things failed, and why. Stop.

## 4. Check the copy

1. Save the next Thing of the outside app: `things next ... > .eva/scratch/things-migration/next.json`.
   - When its `reason` is `noAvailableTime`, no session runs. Run it again with `--minutes 60`.
2. Run `eva things import-check .eva/scratch/things-migration/next.json --json`. It asks Eva's engine for the next Thing, with the same time, and writes nothing.
3. When `same` is false, run steps 1 and 2 once more: a Thing can change its state between two calls.
4. When `same` is still false, tell the person the two Things that the two apps picked. Skip step 7.

## 5. Google Tasks

1. Read the open tasks with your Google tool. When the person has none, or no Google login, go to step 6.
2. Ask the person once whether to move them. Show each task with your proposal:
   - The folder: the folder of its project or case when it clearly belongs to one. Else `Life/Things`.
   - The finish: its due day.
   - The start and the importance: your estimate.
3. When the person agrees, add each task: `eva things add --name <title> --description <notes> --finish <due day> --start <start> --importance <importance> [--folder <folder>] --json`.
4. Mark each task that you added as completed in Google Tasks. Never delete a task.

## 6. Personal rules

1. Read the personal rules in the vault's root `AGENTS.md`.
2. List each rule that names a tool or where things go, such as the outside Things app, Google Tasks, reminders or a task list. Eva's standard rules now cover these.
3. Ask the person once. Quote each rule, and propose to remove it. Remove only the rules that the person agrees to remove. Keep every other rule as it is.

## 7. Finish

Do this step only when the check of step 4 ran and passed. When step 4 did not run, skip this step.

1. Remove the folder `.eva/skills/things`. It holds the skill of the outside program. While it exists, Eva uses it in place of her own `things` skill.
2. Run `things logout --config-dir "$EVA_HOME/things" --json`.

## 8. Tell the person

Say in a few short lines:

- How many Things are now in the vault, and where.
- That the outside app keeps every Thing as a backup.
- What moved from Google Tasks, and which rules changed.
- When the check failed: that Eva stayed logged in to the outside app, and that the person can run this again after a fix.
