# Plan: a task app that picks, with case steps mirrored in it (#1147)

## Why

A case step never reaches the app that tells the person what to do next. A due day depends on the person asking at the right moment. The vault template must describe a setup with two jobs: one app picks what to do, and one app reminds on a day.

## What changes

1. `templates/vault/AGENTS.md`:
   - _Outside the vault_ separates a task (the task app) from a reminder on a given day (the reminder app).
   - The rule "When the person asks what to do now" says that the task app chooses, and that Eva never ranks.
   - A rule says that a thing to do with a due day gets the day as its deadline in the task app, and a dated reminder.
   - The apps table of _Personal rules_ gets the row "The reminder app".
2. `templates/vault/Life/Cases/AGENTS.md`: each step of an open case has a mirror task when the task app can pick. A due day gets a dated reminder.
3. `templates/eva-core/skills/vault-upgrade/CHANGELOG.md`: entry v18, with the edits for an existing vault.
4. Tests in `test/unit/core/vault/vault-template.test.ts` and `vault-structure.test.ts`, first.
5. `docs/guide/reference.md` if a fact on it changes. `shipped-texts.json` through `scripts/vault-template-history.ts`.

## Gaps

1. **Where does the vault say that the task app can pick, and which app reminds?**
   Proposal: the apps table gets a row "The reminder app". Eva learns whether the task app can pick from her tools, as the v15 rule already says. One app can have both roles.
2. **What happens when the task app cannot pick?**
   Proposal: the steps stay in the case file only, as now. The `deadline` still gets a task or a reminder.
3. **Which due days get a dated reminder?**
   Proposal: the `deadline` of a case or a project, and the `due-by` of a step that the person must do. A step that waits for someone gets its reminder on the `due-by` day itself.
4. **Does Eva keep the link of a mirror task in the case file?**
   Proposal: no new key. The title names the case, and the description holds the vault path, so a search finds the task.
5. **Does the upgrade create the mirror tasks of the open cases?**
   Proposal: yes, as one question, only when the task app can pick. The default is "create them".
6. **Does the rule "prefer the things of active projects" stay?**
   Proposal: it stays only for the list that Eva writes when the app cannot pick. When the app picks, Eva gives its answer as it is.

## Decisions

Not yet.
