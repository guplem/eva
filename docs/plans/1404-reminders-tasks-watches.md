# Plan: reminders, tasks and watches (#1404)

## Goal

Eva's prompt, her skills and the vault template keep three roles apart:

- **The reminder app:** a fixed moment only. A given day, such as "pick up the race bib on 9 January", or a given time, such as "tell Alex in the morning".
- **The task app:** everything else that the person does. Its start day and its due day go in the app's own fields.
- **Eva's schedules:** what Eva must read or react to, such as a reply to watch for.

## Files

- `templates/vault/AGENTS.md`: _Outside the vault_ (table, definitions, due day rule, a time that the reminder app cannot keep).
- `templates/vault/Life/Cases/AGENTS.md`: the step keys, the mirror tasks, the due day rule, the watch of a waiting step.
- `templates/vault/Projects/AGENTS.md`: `deadline` and _Things still to do_.
- `templates/vault/Life/Inventory/AGENTS.md`: the payment line.
- `src/core/modes/assistant-base-prompt.md`: _Following a reply_.
- `templates/eva-core/skills/schedule/SKILL.md`: section 1 (pick the place), the watch of a reply, the due-soon message.
- `templates/eva-core/skills/vault-upgrade/CHANGELOG.md`: v22.
- `docs/guide/reference.md`: the reply watch and the due-soon message.
- Tests: `test/unit/core/vault/vault-template.test.ts`, `test/unit/core/vault/vault-structure.test.ts`, `test/unit/core/modes/assistant-base-prompt.test.ts`, and the test of the schedule skill text if one exists.

## Gaps and decisions

1. **How does a near due day reach the person?** A daily schedule with the fixed id `due-soon`. It lists what is overdue, due today or in the next 3 days, and each `deadline` 14 days away or less. It ends with `[[quiet]]` on a day with nothing. Eva creates it the first time she writes a due day and Eva can read the task app's due days, and tells the person. A `due-soon` schedule, on or off, means the person already chose. Source: the `[[quiet]]` marker (#687), and the 14 days of the `DEADLINE` mark of the pinned block.
2. **What if Eva cannot read the task app, or it has no due day field?** The due day gets a reminder in the reminder app, on a day before it with free time, as today. A plain list app keeps its warning.
3. **Where does a start day go without a start field?** At the start of the task's title, such as "From 2026-01-08: renew the card". Never in the reminder app.
4. **A step that waits for someone:** no mirror task, no reminder. Eva watches it with a schedule, created in the same change as the step, with no extra yes: the case rule asks for it. The step keeps the schedule id in a new optional key `watch`, as it keeps `task`. When the step is done or the case closes, Eva turns the watch off. Code that reads steps ignores unknown keys (`src/shared/case-rules.ts`, `src/core/modes/pinned-block.ts`).
5. **The default watch of a reply:** every day (`"every": "1d"`), at a morning time, `"model": "sonnet"`, `until` the chase day. The run answers `[[quiet]]` while nothing came. When the reply came: record it, give the next step, `[[done]]`. On the chase day with no reply: say so, give the next step, offer the chase, `[[done]]`. A reply that Eva cannot read, such as a call, gets one `text` check on the chase day, which costs no model turn. More often than daily only when the person asks or the matter is urgent. Outside a case, Eva still offers the watch and waits for a yes.
6. **A reminder at a set time:** when the tool of the reminder app cannot keep a time, the reminder goes to the calendar as an event at that time, with an alert at its start. Generic rule, no app named.
7. **"Something to watch, read or try some day"** stays a task: it is the person's own action. The new schedule row says "something that Eva must read or react to later".
8. **Structure version:** v22, since the root `AGENTS.md` and two `Life/` rule files change in structure (`src/core/vault/AGENTS.md`). The upgrade creates no task, no reminder and no schedule by itself. After `finish`, it offers to move the existing due-day reminders and the watches of waiting steps.
9. **Personal rules:** the upgrade never changes them. It names each line that the new rules now say, so the person can drop it.
