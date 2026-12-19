# Plan: a migration skill from the outside Things app and Google Tasks (#1416)

## Why

The milestone "Things inside Eva" replaces the outside Things app and Google Tasks with Thing files in the vault (D1, D18). A person who used the outside app must move to the files with no loss, and keep the outside app as a backup. Two people will run it, one of them not technical, so the skill asks plain questions and the code does the copy (code before AI).

## Parts

1. **`eva things import <list-file>`** (code). It reads the JSON of `things list --state all --json` of the outside program, and writes one Thing file for each Thing.
   - `--folder <group>=<folder>` (repeatable) puts the Things of a group (its id or its name) in a folder of the vault. A group with no `--folder` goes to `Life/Things/`.
   - `--settings <file>` reads `things settings --json`, and `--active <file>` reads `things active --json`. They set the session.
   - `--dry-run` writes nothing and prints the plan: each group, its folder, and how many Things it creates and skips.
   - Each file keeps the id of its source Thing. A Thing whose id is in the vault already is skipped, so a second run creates none.
2. **`eva things import-check <next-file>`** (code). It reads `things next --json` of the outside program and asks Eva's engine for the next Thing, with the same available time, without a write. It prints both and whether they are the same.
3. **The `things-migration` skill** of Eva (`templates/eva-core/skills/things-migration/SKILL.md`). It runs the steps, asks the person, and calls the commands.
4. Docs: `docs/things-files.md` (the import), `docs/guide/setup.md` ("Recommended task app" points to the migration), `docs/guide/reference.md` if it lists `eva things` commands.

## Gaps and decisions

1. **Source of the data.** `things snapshot` holds only the ready Things (max 50), not every Thing. Decision: read `things list --state all --json`. It holds every field that the engine reads: dates, completions, last rejection, durations (exact minutes), frequency, schedule, dependencies, Needs by name. It lacks `updateDate`, `lastUpdateOfDependants` and `creationId`, which the pick never reads.
2. **Deleted Things.** The list gives `deleted`, not the date of the delete. Decision: skip them. They stay in the outside app, the backup (D18). A dependency on a skipped Thing counts as done, as Eva does for a missing Thing. The check catches a different pick.
3. **The id of a file.** Decision: the id of the source Thing (a Firestore id). Dependencies and the active Thing then need no mapping, the check compares ids, and a second run finds the id. Eva accepts any id that does not start with `path:`.
4. **Who runs the outside program.** Decision: the skill, with its output in files in the scratch folder. The code reads files only, so a test uses fake files and no process seam is needed.
5. **Needs.** Each Thing names its Needs. The import adds each name to the personal list (D5), merged by name. Unmet Needs of every group merge into one list too.
6. **Session.** The import copies the start and length of the session, the unmet Needs, the avoided groups (as their folders), the avoidance type, the minimum importance, the short-first setting and the active Thing with its date. It overwrites Eva's session: the check needs the same session.
7. **The check.** The outside `next` gives `availableMinutes`. Eva's engine picks with that time, so both see the same session. When no session runs, the skill passes `--minutes 60` to the outside program.
8. **Google Tasks.** The chat reads them with its Google tool. The skill asks once, with the list and a proposed folder, start and importance for each task. Then it adds each Thing with `eva things add`, and marks the task as completed (D18).
9. **Personal rules.** The skill lists each rule in the vault's root `AGENTS.md` that names a tool or where a thing goes, and proposes to remove it. The person decides (D17, D18).
10. **The end.** After a check that passes, the skill removes `.eva/skills/things` (it replaces Eva's own `things` skill by its name) and runs `things logout`. When the check fails, it does neither, and tells the person.
11. **The vault upgrade offer** belongs to #1420. This change only adds the skill.
