# Plan: the `eva things` command and the `things` skill (#1411)

## Goal

`eva things` manages every Thing of the person through `ThingsService` (#1410). A new skill of Eva, `things`, teaches her to use it. `eva things due-soon` prints the Things of D15.

## Shape

- `src/core/things/thing-view.ts`: the view of a Thing for a front end (state, block reason, completion, Needs, dependencies, dates), the state filters, and the due-soon rule (D15). Plain code, no front end, so the web app (#1412) and the briefing (#1418) reuse it.
- `ThingsService` gets what the command needs and lacks: `setActive`, `sorted`, a read of the whole state for views, and the removal of the last completion.
- `src/frontends/cli/things-arguments.ts` parses `eva things ...`. `src/frontends/cli/things-command.ts` runs it and prints text, or JSON with `--json`.
- `templates/eva-core/skills/things/SKILL.md`: the skill.
- Docs: `docs/guide/reference.md` (the commands), `docs/things-files.md` (a pointer to the command).

## Subcommands

`list`, `show`, `sorted`, `next`, `active`, `add`, `edit`, `move`, `complete`, `uncomplete`, `reject`, `delete`, `restore`, `session` (`start`, `change`, `end`), `needs` (`add`, `edit`, `remove`), `snapshot`, `due-soon`. Each one takes `--json`.

## Gaps and decisions

1. **In the CLI process, or through the running Eva?** Decision: in the CLI process, on the vault of this machine. The command then works when Eva is stopped (plug and play). A chat already writes vault files directly; Eva's own sync commits them, as for any note. `ThingsService` reads the files again on each operation, and writes each file atomically.
2. **A Thing reference.** The id or the vault path, as `ThingsService` takes it. No group prefix: the folder is the group (D4).
3. **Group options.** `--folder <vault folder>` replaces `--group`. The session avoids folders.
4. **Time zone.** The `timeZone` setting, else the computer's zone. No `--tz`: the setting is the one home (AGENTS.md).
5. **Owner.** The person only. Eva's own Things come with the runner (#1415) and "Eva's work" (#1417).
6. **Durations.** A text with units, as in the files (`15m`, `1h 30m`), or a bare number of minutes, as in the original.
7. **`next`.** It picks the best Thing and makes it active, as the session of the app does. No pick without the active Thing: one path, fewer options.
8. **The skill name.** `things`, the name of the outside program's skill. A vault skill with that name replaces Eva's, so a person keeps the outside program until the migration (#1416) removes the old skill.
9. **Due soon (D15).** Days left = calendar days in the person's zone from today to the finish day. Shown when the days left are a Fibonacci number, or below 0 while the Thing is not done. Only when the start has passed or is missing. Also on the day that the start passes, when it has a finish. Never a fully finished or a deleted Thing.
10. **Errors.** An `EvaError` code, as JSON on stderr with `--json`: `{"error":{"code","message"}}`.
