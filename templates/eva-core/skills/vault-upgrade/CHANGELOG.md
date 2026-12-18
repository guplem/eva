# Vault structure changes

Each entry is one version of the vault structure, oldest first. `.eva/vault-structure.json` records the version that a vault follows. A vault with no record follows version 2. Eva reads the `Version` and `Summary` lines of each entry, so keep their shape.

## v3

- **Version:** 3
- **Date:** 2026-11-03
- **Pull request:** https://github.com/guplem/eva/pull/794
- **Summary:** Your notes in Life/ get one folder for each thing, such as a person, an object or a case, with clear rules for each folder. Your own rules get a section of their own.
- **Migrations first:** 2026-11-02-eva-scratch, 2026-11-02-general-project-type, 2026-11-02-pinned-files, 2026-11-03-format-settings

### What changes, and why

The examples are generic: a vault can have any folder names.

1. **`Life/` groups by kind of thing, not by topic.** Old topic folders, such as `Life/Car/`, `Life/Home/`, `Life/Couple/`, `Life/Family/`, `Life/Career/` or `Life/Sport/`, split by what each note is about:
   - A thing or a home, with its contracts and insurance → `Life/Objects/<Type - Model - ID>/Object.md`. A home's electricity or rent goes in the home's folder. ID: a plate or a serial number, the last 4 characters of an IMEI or MAC, or else the purchase year.
   - A matter with steps that ends, such as a claim, a race to prepare, or a job application → `Life/Cases/YYYY-MM-DD-name/Case.md`.
   - A person → `Life/People/<Full Name>/Person.md`, with a link to their contact. A couple folder goes into the partner's folder. A family folder becomes one folder for each person. A note about several people stays loose in `Life/People/`.
   - A pet → `Life/Pets/<Name>/Pet.md`.
   - A job, full-time studies, volunteering or a sabbatical → `Life/Periods/YYYY-MM-DD-name/Period.md`. An app built at a job or a hackathon → its project. The day-to-day work of a job → a project. A job's or study's own record that sits in a project folder, such as a contract, pay, equity, payslips or grades → beside its `Period.md`; the project's `AGENTS.md` says where the record is.
   - Body and mind → `Life/Health/`, also health notes that sit elsewhere, such as in `Toolbox/`. A training plan → `Methods/`.
   - Money that stays → `Life/Finances/`. A day → `Life/Diary/`.
   - Knowledge, by the table of the root `AGENTS.md`: to understand → `Library/`, steps to follow → `Methods/`, copy and use → `Toolbox/`. A knowledge folder in the wrong one moves too.
   - A note that mixes kinds, such as a career note with a section on a hackathon and one on a job application, splits by section: the note moves to the place of its main section, and each other section moves where its kind goes. A note about a whole career may stay in `Life/Periods/`.

   Why: everything about one thing lives in one folder, always with the same shape, so Eva never doubts where to store or look.

2. **The root `AGENTS.md` becomes the v3 map,** and each folder in `Life/` gets its own `AGENTS.md` with its names, fields and statuses, in the exact text of the template. `README.md` becomes two lines. Why: clear folder rules with no list of exceptions. Eva's own logic, such as pinning, lives in Eva. (`.eva/AGENTS.md` comes earlier, through the template alignment.)
3. **_Personal rules_ holds the person's own rules.** In a vault without the section, the upgrade adds it from the template, with the "Outside the vault: my apps" table and the lines that the person chose to keep. Among those lines, one that the v3 template, Eva's base prompt or a `Life/*/AGENTS.md` already says is proposed to leave out; one that contradicts a v3 rule is proposed to keep as an exception, naming the rule. A note that maps where the person keeps things in outside apps, such as a storage map, moves into it, after the person approves. In a vault that has a `## Personal rules` section already, the upgrade keeps it byte for byte, and only adds the apps table when it is missing. Why: one home for the person's own rules, which later upgrades never touch.
4. **What lives outside the vault is linked, not copied.** A local copy of an outside service, such as a contacts export, becomes a link. Two notes with the same content, the same title or the same first paragraph, such as two copies of one guide, become one after the person approves, with the lines that only the other had. A fact that already lives at its place is removed from the old note and linked, after the person approves; a dated record, such as a diary day, stays as it is. Why: each fact lives in one place.
5. **`.eva/assistant.md` keeps only the person's own style and behaviour.** It becomes the short v3 file, plus the lines that the person wrote and chose to keep. A line that Eva's base prompt now holds, such as its limits, is proposed to leave out. Old template rules, such as the date format or "the language lives in About me", go: Eva's base prompt and format settings now hold them. Why: what belongs to Eva lives in Eva.
6. **About me becomes the v3 note.** A migration already moved Eva's settings out of it and added `pinned: full`. The upgrade leaves only the basic identity, such as the name, pronouns, birth date, own contact, region, home and languages. Other text in it moves to its place, after the person approves. `work` links the open job in `Life/Periods/`. Why: About me is pinned in full, so it must stay small.
7. **About me's other facts go to their places,** after the person approves:
   - Diet and allergies → `Life/Health/Allergies and Diet.md`. The upgrade creates it from the template when it is missing. Otherwise it merges the old fields into it.
   - Sleep → `Life/Health/`.
   - Each person → `Life/People/<Full Name>/Person.md`, or the contacts app. A pet → `Life/Pets/`.
   - Each date → the contacts app, such as a birthday linked from `Person.md`, or the calendar, or the note that it belongs to.

   Then the upgrade removes them from About me. Why: each fact lives in one place.

8. **Leftovers go:** an empty `Notes/` folder from the old template, and vault skills that do what one of Eva's own skills now does, such as an old copy of `about-me` or `schedule` in `.eva/skills/`, after the person approves.
9. **Done by code migrations before the upgrade starts:** project `description` → `summary` and `> Important:` → `pinned: summary`; Eva's settings out of About me, and `pinned: full`; project `type`; the `.eva/scratch/` line of `.gitignore`. `eva vault-upgrade start` checks that `.eva/migrations.json` lists their ids. Eva protects the old `Scratch/` while it exists, and keeps its `.gitignore` line. The upgrade points each instruction that reads or writes `Scratch/` in the vault's own skills to `.eva/scratch/`, and each other note that mentions it after the person approves, but never a replaced file or an existing `## Personal rules` section. A dated record, such as a diary day, and a link to a file still in the old `Scratch/` stay as they are. A rule about `Scratch/` goes into _Personal rules_ only pointed to `.eva/scratch/`.

### How to detect a vault that has it

The root `AGENTS.md` has the v3 sections, such as _Personal rules_. Each folder of the v3 `Life/` has its `AGENTS.md`. `Life/` holds no other folder. Then the upgrade only records the version. Otherwise it runs, and asks only about what differs.

### What to ask, all in the one message up front

1. The person's own lines in each replaced file (root `AGENTS.md`, `README.md`, `.eva/assistant.md`, About me), and where to keep each one: leave out a line that v3 already says, and keep a line that contradicts v3 as an exception (item 3).
2. Yolo mode. When the answer is no, the whole move plan, grouped, for approval. When it is yes, no place is asked.
3. Moving a storage map, or a note like it, into _Personal rules_.
4. Where the other text of About me goes, and where each of its facts goes (item 7).
5. What to pin.
6. Each deletion, such as a duplicate, an empty leftover folder or a leftover skill. For a duplicate, which copy stays.
7. The schedule edits that the moves need, approved once for all.
8. The git-ignored files of the vault, and where each one goes.
9. Each other note that mentions `Scratch/` (not a replaced file, not an existing _Personal rules_ section): point it to `.eva/scratch/`. A dated record, such as a diary day, stays as it is.

## v4

- **Version:** 4
- **Date:** 2026-11-03
- **Pull request:** https://github.com/guplem/eva/pull/850
- **Summary:** Your projects get clear dates and goals: the day they started and closed, an optional objective and an optional deadline.
- **Migrations first:**

### What changes, and why

1. **The _Projects_ section of the root `AGENTS.md` names four more keys** in its front matter example, each with one line that says what it means: `started`, `closed`, `objective` and `deadline`. Replace the _Projects_ section with the exact text of `template/`. Leave the rest of the file as it is. Why: an agent that reads only the vault knows when a project began, when it is done, and which date it must not miss.
2. **Nothing else moves.** No note changes. A project keeps the keys that it has. A project with no `started` started at `created`.

### How to detect a vault that has it

The front matter example in the _Projects_ section of the root `AGENTS.md` names `closed`, `started`, `objective` and `deadline`. Then the upgrade only records the version. Otherwise it runs, and asks only about what differs.

### What to ask, all in the one message up front

1. Each line of _Personal rules_ that now says the same as the new _Projects_ text, such as a rule about `closed`. The default is "leave it out". This is the one change to _Personal rules_ that the person can approve, because the line is now a template rule.

## v5

- **Version:** 5
- **Date:** 2026-11-03
- **Pull request:** https://github.com/guplem/eva/pull/852
- **Summary:** Eva reads your principles and your methods before she acts, and follows the steps that you keep, such as how to start a project. The rule now lives in your vault's map, so you can change it.

### What changes, and why

1. **The root `AGENTS.md` gets the folder rule for `Principles/` and `Methods/`,** in the exact text of the template, at the end of _What they know_. Before the agent acts on a request, it lists both folders, reads the notes that fit, and follows each method that fits. It never greps them. Why: Eva's base prompt held the rule for `Principles/` only, and the person could not change it. A method, such as the steps for a new project, was read only when a search found it.
2. **Nothing else changes.** The rest of the root `AGENTS.md` stays as it is, with each of the person's own lines. A line of the person that already says the new rule is proposed to leave out. No note moves. `README.md`, `.eva/assistant.md`, `Life/About me.md` and each `Life/*/AGENTS.md` stay as they are.

### How to detect a vault that has it

The root `AGENTS.md` says "Before you act on a request, list `Principles/` and `Methods/`." Then the upgrade only records the version.

### What to ask, all in the one message up front

1. The person's own lines in the root `AGENTS.md` that the new rule already says, and whether to leave each one out.

## v6

- **Version:** 6
- **Date:** 2026-11-04
- **Pull request:** https://github.com/guplem/eva/pull/860
- **Summary:** Each project records the work and the use apart. The status is the work: active, paused or closed. A new `in-use` key says that you use the project.
- **Migrations first:** 2026-11-04-project-in-use

### What changes, and why

1. **The _Projects_ section of the root `AGENTS.md` names the new status list and the `in-use` key.** The front matter example says `status: active # active, paused or closed` and shows `in-use: true`. The text under it says what the status and the key mean, and the lines of `started`, `closed` and `objective` change. Replace the _Projects_ section with the exact text of `template/`. Why: the old text had one status for both. A tool that the person builds and uses could not be both. A closed tool that they still use left the pinned block.
2. **The `Projects/` row of the table at the top of the root `AGENTS.md` says that an idea is a `paused` project.** Replace the old sentence "An idea for one is a project with status `idea`." with the sentence of `template/`. Leave the rest of the table as it is.
3. **The project files changed already.** The migration of the "Migrations first" line turned each `status: in-use` into `status: closed` with `in-use: true`, and each `status: idea` into `status: paused`. Search `Projects/*/AGENTS.md` for a status `in-use` or `idea` that is still there, such as one that an older Eva wrote after the migration, and fix it the same way.
4. **Nothing else changes.** No note moves. `README.md`, `.eva/assistant.md`, `Life/About me.md` and each `Life/*/AGENTS.md` stay as they are.

### How to detect a vault that has it

The front matter example in the _Projects_ section of the root `AGENTS.md` says `status: active # active, paused or closed` and names `in-use: true`. Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each line of _Personal rules_ that names the status `in-use` or `idea`, or says that a project has one status. The default is "leave it out": the new _Projects_ text says the rule now. This is the one change to _Personal rules_ that the person can approve, as in v4.
2. Each project file with a status `in-use` or `idea` that the migration did not reach, with the fix of step 3. The default is "fix it".

## v7

- **Version:** 7
- **Date:** 2026-11-06
- **Pull request:** https://github.com/guplem/eva/pull/902
- **Summary:** Each kind of note gets a smaller header that reads more clearly. A case lists its steps, a moment has its time zone, a project can link its result, and any note can have aliases and tags.
- **Migrations first:** 2026-11-06-project-created-offset

### What changes, and why

The examples are generic: a vault can have any notes.

1. **The root `AGENTS.md` gets a _Front matter_ section and a new _Projects_ section.** _Front matter_ says which keys any note can have (`summary`, `aliases`, `tags`), how to reuse a tag, that a reference to a note is its path, and how to write a day and a moment. _Projects_ drops `started` and `cv`, and adds `result`, the rule for `repos` and two optional body sections. Replace these parts with the exact text of `template/`: the _Entities_ and _Projects_ sections, the rules "Nothing moves when it ends" and "Before deleting anything" of _Where things go_, the `Life/About me.md` row of the table, and the date sentence of _Writing_. Leave the rest of the file as it is. Why: each key now has one meaning, and a moment is exact in any time zone.
2. **`Life/Cases/`, `Life/Periods/`, `Life/People/`, `Life/Pets/` and `Life/Objects/` get the new `AGENTS.md`,** in the exact text of `template/`. In `Life/Health/Allergies and Diet.md`, the comment of `pinned` says "every Assistant chat", as in `template/`.
3. **Each project file changes,** in `Projects/*/AGENTS.md`:
   - `created` with a time already has its offset from UTC, such as `2026-01-31T09:15+01:00`: the migration of the "Migrations first" line added it, with the `timeZone` setting. Never compute an offset by hand.
   - `started` goes. When the work started much later than `created`, such as weeks later, first write one line in the text, such as "The work started on 2026-03-02."
   - `cv` becomes a `## Work and achievements` section, after the first paragraph of the text, with the same words.
   - Each `repos` entry that `git clone` cannot use leaves `repos`. For a link to a folder, such as `.../tree/main/web`, name the folder in the text. For a link to the repository's own page, such as `.../tree/main`, write the repository address instead, such as `https://github.com/example/example-app`, unless `repos` lists it already.
   - Each line under `## Links` gets a short label, such as `- Video: https://...`.
   - A link where the person uses the result, such as a website or a store page, can become `result`, after the person approves.
4. **Each period changes,** in `Life/Periods/*/Period.md`: `kind` becomes `type`, with the same value. `status` goes: a period is open while `to` is empty or a day that has not passed. Keep a future `to`, such as the end of a contract. `cv` becomes a `## Work and achievements` section after the first paragraph. When a closed period has no `to`, ask the person for its last day.
5. **Each case changes,** in `Life/Cases/*/Case.md`:
   - `status` and `next` become `steps`. For an open or waiting case, `next` becomes the current step: `step` and `due-by` from `next`. When `next` has no date, propose a `due-by` as the Cases rules say: two weeks away for a case that waits, one to three months for a blocked one. List the case in the report. When the status was `waiting`, add `waiting-for` with who the case waits for, from `next.step` or the text. Add the steps that the dated lines of the text show as done before it, each with its `done-on`. Put a text of a step, such as `step` or `waiting-for`, in double quotes when it holds a comma, a colon or a `#`.
   - A closed case keeps its `closed` date and its done steps, if any. When it has no `closed` date, take the day of its last dated line, and list it in the report.
   - `about` goes. Before that, write each of its paths at the start of the text, as a link.
6. **Each person, pet and About me change:**
   - In `Life/People/*/Person.md`, a `relation` through someone gets that person's folder path, such as `cousin of Life/People/Marta Example`, when the folder exists.
   - In `Life/Pets/*/Pet.md`, `vet` moves to the text. A death date in `summary` becomes `death`.
   - In `Life/About me.md`, edit the header in place, and keep each value of the person. `nickname` becomes `aliases`, as a list. `region` moves into `places.home`. When `places` is not a map, keep its text as `places.home.address`. Add `lat` and `lon` to `places.home` when they are known, such as the center of its city. `hemisphere` goes once `places.home` has `lat`: Eva finds it from the latitude. `work` becomes a list of the open jobs and studies, each with its `period` and its hours. The comments of `pinned`, `aliases`, `places` and `work` take the text of `template/`.
7. **Eva reads the old keys too,** until the upgrade ends. Nothing breaks in the meantime.

### How to detect a vault that has it

The root `AGENTS.md` has a _Front matter_ section, and `Life/Cases/AGENTS.md` names `steps`. No `Case.md` has `status`, `next` or `about`. No `Period.md` has `kind` or `status`. No project `AGENTS.md` has `started` or `cv`. `Life/About me.md` has no `nickname` and no top-level `region`. Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each line of _Personal rules_ that names `started`, `cv`, a case `status` or `next`, a period `status` or `kind`, or `about`. The default is "leave it out": the new texts say the rule now. This is the one change to _Personal rules_ that the person can approve, as in v4.
2. Each other note that tells an agent to write a removed key, such as a method in `Methods/` that sets `started`. The default is "update it to the new key".
3. Each case whose `waiting-for` is not clear from its text, with your best guess as the default.
4. Each closed period with no `to`, and each closed case with no `closed` date, with the day of its last dated line as the default.
5. Each project link that could become `result`, as one list, with "yes to all" as the default.

## v8

- **Version:** 8
- **Date:** 2026-11-14
- **Pull request:** https://github.com/guplem/eva/pull/936
- **Summary:** The businesses and self-employed people that serve you, such as your car workshop, your plumber or your dentist, get a folder of their own. Places to visit some day go to your maps app.

### What changes, and why

The examples are generic: a vault can have any notes.

1. **The vault gets `Life/Providers/`,** with its `AGENTS.md` in the exact text of `template/`. A provider is a folder with `Provider.md`: the service, the status, the contact and dated verdicts. A self-employed person has both a provider folder and a person folder, linked both ways. Why: "my workshop" or "the plumber we used" had no home. Its facts ended in a person's note, in an object's note, or nowhere.
2. **The root `AGENTS.md` names the new folder and the maps app.** Replace these parts with the exact text of `template/`: the `Life/People/` row of the _Their life_ table and the new `Life/Providers/` row after it, the table of the _Outside the vault_ section, step 6 of _Where things go_, the first sentence and the table of _Entities_, and the rule "A reference to another note is its path" of _Front matter_. Leave the rest of the file as it is.
3. **The apps table of _Personal rules_ gets the row `| The maps app | not set |`** after its last row. Add it only when the section has that table and no row for the maps app. When the table is missing, add nothing, and write it in the report. Change no other line of the section.
4. **`Life/People/AGENTS.md`, `Life/Objects/AGENTS.md`, `Life/Pets/AGENTS.md` and `Life/Health/AGENTS.md` get the new text** of `template/`. A person's `relation` can name a provider by its path. A finished repair names its provider by its path. A pet's vet and a doctor's clinic can be providers.
5. **Provider facts can leave their old notes,** only for each provider that the person approves. Search `Life/People/*/Person.md`, `Life/Objects/*/Object.md` and `Life/Pets/*/Pet.md` for a business or a self-employed person that serves the person, such as a hairdresser, a plumber, a workshop, a clinic or a vet. Commit the providers in their own group, such as "Give each provider its folder". For each approved provider:
   - Name its folder as `Life/Providers/AGENTS.md` says. A self-employed person with no trade name gets `<Full Name> - <Service>`.
   - When a whole folder in `Life/Objects/` is about the provider, `git mv` the folder to `Life/Providers/`, and `git mv` its main file to `Provider.md`. Then give it the keys of `Life/Providers/AGENTS.md`: `service` and `status: current`. Before you remove an old key that a provider does not have, write its fact as a line in the text.
   - Otherwise, create `Provider.md`. Never move a folder in `Life/People/`: other notes link to it as a person. Write each service fact in `Provider.md` before you remove it from the old note. From a `Person.md`, the facts that move are how to book, opening hours, who to ask for, a customer number, prices, jobs and verdicts. From an `Object.md` or a `Pet.md`, only how to book, opening hours, who to ask for and a customer number move. Move each file beside the old note that is about the service with `git mv` too.
   - For a self-employed person, keep or create the folder in `Life/People/` with only what is personal. Set `relation` to the role at the provider's path, such as `plumber at Life/Providers/Joan Example - Plumber`. Keep an old `relation` that differs as a dated line. Add the person's path to the provider's `people`.
   - For an object or a pet, keep each dated repair or visit line where it is. Replace the provider's plain name in it with the provider's path.
   - Fix each link that a move breaks.

### How to detect a vault that has it

`Life/Providers/AGENTS.md` exists, and the _Entities_ table of the root `AGENTS.md` has a `Provider` row. The table of the _Outside the vault_ section, above _Where things go_, has a row for the maps app. The apps table of _Personal rules_ has a row for the maps app, or there is no apps table. `Life/People/AGENTS.md` names `Life/Providers/`. Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each provider found in a `Person.md`, an `Object.md` or a `Pet.md`, as one list, with its new folder name and the facts that move. The default is "no", so "yes to all" moves nothing. The person answers "move all" to move every provider in the list.
2. Each line of _Personal rules_ that sends a provider or a place to visit somewhere else, such as "Restaurants to try go to the task app". The default is "keep it as an exception", with the rule that it overrides.

## v9

- **Version:** 9
- **Date:** 2026-11-15
- **Pull request:** https://github.com/guplem/eva/pull/941
- **Summary:** Everything you have or use, such as a car, a software licence, a subscription or a bank account, gets one folder: Life/Inventory. Life/Objects and Life/Finances merge into it.
- **Migrations first:**

### What changes, and why

The examples are generic: a vault can have any notes.

1. **`Life/Objects/` becomes `Life/Inventory/`, and each `Object.md` becomes `Item.md`.** `git mv Life/Objects Life/Inventory`, then `git mv` each `Object.md` to `Item.md` in its folder. Give each item the key `kind`: `thing` for a physical thing, or the kind that fits, such as `document` for a passport. Keep every other key. Why: one question, "do I have it or use it?", now decides. A software licence, a subscription or a bank account had no clear home, and two chats could file one in two places.
2. **Each note of `Life/Finances/` moves to its place:**
   - An account, a card, an investment, a pension plan, a subscription, the phone line, a will, or a loan or a policy that covers no single thing, such as a personal loan or health insurance → its own item, `Life/Inventory/<Type - Name - ID>/Item.md`. `git mv` the note to that path. Write its facts as the keys of `Life/Inventory/AGENTS.md`: `kind`, `status`, `provider`, `cost` and `renews`. Keep the rest as text. `git mv` each file that belongs to the note, such as its contract, to the item's folder. The old folder was flat, so the person approves the place of each file that is not a note.
   - A note with one row for each of many small subscriptions, such as `Subscriptions.md` → one item for each row. `git mv` the note to the item of its first row. Copy each other row to its item, then remove it from the moved note, so each fact lives in one file.
   - A contract of a thing, a home or a pet, such as the home insurance or a car loan → that thing's folder. For a thing or a home, add its cost to the thing's `cost` list, with `for`. For a pet, write the cost as a line in the text of `Pet.md`.
   - A plan with steps that is not done, such as an investment plan to carry out → a case. `git mv` the note to `Life/Cases/YYYY-MM-DD-name/Case.md`, dated on the day of the note's first commit, and give it `opened` and its steps. When a done plan created a product, such as a fund, the product is an item that links the case.
   - A goal of one account → a line in its `Item.md`. A goal with steps, such as saving for a home → a case.
   - A method, such as how the person invests → `Methods/`.
3. **A secret moves to a `.eva-secret` file,** after the person approves, and only when the vault has an encryption password. A software licence key, a full card number or a PIN that sits in plain text in a note goes to a `.eva-secret` file beside its `Item.md`, such as `Licence.txt.eva-secret`. Write the file, but never `git add` it: `finish` refuses a plain secret on the branch. `finish` commits the file with the notes written meanwhile, and Eva encrypts it then. Remove the secret from the note in the same group as the note's move. A `.secrets` file that already exists moves with `git mv` and stays encrypted.
4. **The root `AGENTS.md` names the new folder.** Replace these parts with the exact text of `template/`: the `Life/Cases/`, `Life/Objects/` and `Life/Providers/` rows of the _Their life_ table, where `Life/Inventory/` takes the place of `Life/Objects/`; the steps of _Where things go_, where steps 5 and 6 change and the old step 9 goes; the rule "A password or a key of something in the vault"; and the first sentence and the table of _Entities_. Remove the `Life/Finances/` row. Leave the rest of the file as it is.
5. **`Life/Inventory/AGENTS.md` gets the exact text of `template/`,** and so do `Life/Cases/AGENTS.md`, `Life/Providers/AGENTS.md`, `Life/Health/AGENTS.md` and `Life/Diary/AGENTS.md`. Delete `Life/Finances/AGENTS.md`. Delete the empty `Life/Finances/` folder after you list its git-ignored files and move each one where the person said.
6. **Each link follows its note.** Search every note, `.eva/widgets.json`, `.eva/schedules.json` and `.eva/secret-files` for `Objects/`, `Object.md` and `Finances/`, with or without `Life/` before them, so a relative link such as `../Finances/` shows too. Write each new path: `Life/Inventory/<folder>`, `Item.md`, or the new place of a Finances note. Replace a pattern of `.eva/secret-files` that names a whole old folder, such as `Life/Finances/**`, with one pattern for each moved secret file. Never change a dated record, such as a diary day, except for the path.
7. **Each git-ignored file moves where the person said.** `git mv Life/Objects Life/Inventory` also moves the git-ignored files inside, but git keeps no record of them. Write each move of a git-ignored file in the list that `start` named, this one included, so `drop` and `undo` can move it back.
8. **An account that lives only in the note of another thing,** such as a shared bank account named only in the home's note, can get its own item, after the person approves. The other note then links it by its path.
9. **Eva reads the old folder until the upgrade ends.** The Inventory page of the web app shows `Life/Objects/` while the vault has no `Life/Inventory/`.

### How to detect a vault that has it

`Life/Inventory/AGENTS.md` exists. `git ls-files Life/Objects Life/Finances` lists nothing. No `Life/Inventory/*/Object.md` exists. The _Entities_ table of the root `AGENTS.md` has an `Item` row, and its _Their life_ table has no `Life/Finances/` row. Then the upgrade only records the version.

### What to ask, all in the one message up front

1. The place of each note in `Life/Finances/`, as one list: its new item folder and `kind`, a thing's folder, a case or `Methods/`. List each other file of the folder, such as a contract PDF, with the item that it belongs to. Ask for the year of each new item folder that no note gives. The default is the place that you propose.
2. Each old object whose `kind` is not `thing`, such as a passport, with your proposal as the default.
3. Each account, subscription or line that lives only in the note of another thing (item 8). The default is "no", so "yes to all" moves nothing.
4. Each licence key, full card number or PIN in plain text in a note, and its new `.eva-secret` file. The default is "move it". Ask only when the vault has an encryption password. Otherwise, list them in the report.
5. Each line of _Personal rules_ that names `Life/Objects/`, `Object.md` or `Life/Finances/`. The default is "update the path". This is the one change to _Personal rules_ that the person can approve, as in v4.
6. Each other note that tells an agent to write to `Life/Objects/` or `Life/Finances/`, such as a method or a skill in `.eva/skills/`. The default is "update it to the new place".
7. The edits of `.eva/schedules.json`, `.eva/widgets.json` and `.eva/secret-files` that the moves need, approved once for all.
8. The git-ignored files of `Life/Objects/` and `Life/Finances/`, and where each one goes.

## v10

- **Version:** 10
- **Date:** 2026-11-15
- **Pull request:** https://github.com/guplem/eva/pull/950
- **Summary:** Clearer rules for the files you keep: a group of files stays whole, small files stay even when the web has them, a spreadsheet keeps its formulas as text, and each job files its records by topic.
- **Migrations first:**

### What changes, and why

1. **The root `AGENTS.md` decides by group, not by file.** Add the rules "Decide by group, not by file" and "Keep a small file, even when the web has a copy" of `template/` after the rule "Small files can live in the vault". Replace the cloud drive row of the table of _Outside the vault_ with the exact text of `template/`. Leave the rest of the file as it is. Why: a folder of captures with one big file ended up split between the vault and the cloud drive, and a person who opened the vault saw an incomplete set. Fonts and free kits were left out because the web had them, then had to come back from the trash.
2. **The root `AGENTS.md` says how to keep a spreadsheet.** Add the two spreadsheet rules of _Writing_ from `template/`, after the rule "Prefer plain text". Why: each chat stored a spreadsheet in its own way. An export loses Google-only functions and scripts, and values alone hide the logic.
3. **The root `AGENTS.md` keeps the few work files of a job in its period.** Replace the _Not here_ cell of the `Life/Periods/` row of the _Their life_ table with the exact text of `template/`. Leave the rest of the file as it is.
4. **`Life/Periods/AGENTS.md` gets the exact text of `template/`.** The records of a period go in `Documents/<topic>/`, each named `YYYY-MM-DD Name.ext`. The few work files of a job with little material go in `Work/`. Why: "beside `Period.md`" gave no structure, and a project for one to-do list added a folder that nobody opens.
5. **Existing periods can follow the new layout,** after the person approves. For each period with records loose beside `Period.md`, `git mv` each record to `Documents/<topic>/YYYY-MM-DD Name.ext`, with the date in the document. Take any ID number out of the name. Add the `## Documents` section to `Period.md`. Fix each link that a move breaks.
6. **Nothing else moves.** No note leaves the vault, and no file comes back from the cloud drive. `README.md`, `.eva/assistant.md`, `Life/About me.md` and each other `Life/*/AGENTS.md` stay as they are.

### How to detect a vault that has it

The root `AGENTS.md` says "Decide by group, not by file." and "A spreadsheet becomes a note, plus its export." `Life/Periods/AGENTS.md` names `Documents/<topic>/` and `Work/`. Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each line of _Personal rules_ that says where a big file, a font, a spreadsheet or a job's record goes. The default is "keep it as an exception", with the rule that it overrides.
2. Each period with records loose beside `Period.md`, as one list, with the new path of each record (item 5). The default is "no", so "yes to all" moves nothing. The person answers "move all" to move every record in the list.

## v11

- **Version:** 11
- **Date:** 2026-11-21
- **Pull request:** https://github.com/guplem/eva/pull/1003
- **Summary:** Your habits get a folder of their own, Life/Habits, for habits of any kind, such as reading or exercise. The Habits widget offers it as its default folder.
- **Migrations first:**

### What changes, and why

1. **The vault gets `Life/Habits/`,** with its `AGENTS.md` in the exact text of `template/`. Each habit is one JSON file, which the Habits widget of the home page reads and writes. Why: habits are of many kinds, such as reading, a behaviour or exercise. `Life/Health/` holds only body and mind, and `Methods/` holds steps to follow, not a record of what the person did.
2. **The root `AGENTS.md` names the new folder.** Replace these parts with the exact text of `template/`: the `Life/Health/` row of the _Their life_ table and the new `Life/Habits/` row after it, and step 8 of _Where things go_. Leave the rest of the file as it is.
3. **`Life/Health/AGENTS.md` gets the exact text of `template/`:** one more _Not here_ line sends a habit to `Life/Habits/`.
4. **Nothing moves by itself.** A habits folder that the person picked for the Habits widget elsewhere, such as `Life/Health/Habits/`, stays where it is: the widget keeps the folder that the person picked, and a new default never moves data. Move it only after the person approves: `git mv` each habit file (`*.json`) into `Life/Habits/`, then write in the report that the person must pick the new folder for the widget: **Remove** it in **Settings > Personalize > Widgets**, then **Turn on** again and press **Use the default folder**. Their data stays in the vault.

### How to detect a vault that has it

`Life/Habits/AGENTS.md` exists, and the _Their life_ table of the root `AGENTS.md` has a `Life/Habits/` row. Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each folder of habit files outside `Life/Habits/`, such as `Life/Health/Habits/`, and whether to move it (item 4). The default is "no".
2. Each line of _Personal rules_ that says where habits go. The default is "keep it as an exception", with the rule that it overrides.

## v12

- **Version:** 12
- **Date:** 2026-11-21
- **Pull request:** https://github.com/guplem/eva/pull/1029
- **Summary:** Life/Habits leaves the vault map, and v11 is withdrawn. The Habits widget still uses Life/Habits as its default folder, creates it when you turn it on, and tells Eva where your habits live. Your habit files stay where they are.
- **Migrations first:**

### What changes, and why

This entry withdraws v11. Why: the Habits widget does not need the vault map. Its form creates `Life/Habits` when the person turns it on, and its `prompt` line tells Eva in every chat where the habits live, with the folder that the person picked. Eva also writes `DATA_FORMAT.md` in that folder. So the map held the same fact a second time, and it tied the vault structure to an optional widget.

1. **A vault below version 11 does nothing for v11 and v12.** Together they change nothing. Skip the v11 entry, ask nothing about it, and only record the version.
2. **The root `AGENTS.md` goes back to its v10 text in two places.** Remove the `Life/Habits/` row of the _Their life_ table. Replace the `Life/Health/` row and step 8 of _Where things go_ with the exact text of `template/`: the sentence "A habit tracked day by day → `Life/Habits/`." leaves the row, and step 8 is again "8. About body or mind → `Life/Health/`." Leave the rest of the file as it is.
3. **`Life/Health/AGENTS.md` loses one line:** the _Not here_ line "A habit that the person tracks day by day, such as a daily walk or meditation → `Life/Habits/`." Leave the rest of the file as it is.
4. **`Life/Habits/AGENTS.md` goes only when it is Eva's text.** Compare it with the v11 text below, which `template/` no longer has. When it matches, `git rm` it. When the person changed it, keep it, unless they say to delete it.
5. **Nothing else moves, and nothing else goes.** The folder `Life/Habits/` and each habit file in it, such as `read.json`, stay where they are, also `DATA_FORMAT.md`. A folder that the person or the widget uses is never moved or deleted. When `AGENTS.md` was the only file in `Life/Habits/`, git drops the empty folder with it: nobody used it, and the widget's **Create the default folder** button creates it again. `.eva/widgets.json` and _Personal rules_ stay as they are.

The v11 text of `Life/Habits/AGENTS.md`:

```text
# Habits

The habits that the person tracks day by day, of any kind: reading, exercise, meditation, a behaviour to keep or to stop.

- **One JSON file for each habit,** such as `read.json`. The name is the habit's name in lowercase, with ASCII letters, digits and hyphens only. Never `index.json`.
- **The Habits widget of the home page reads and writes these files.** When the widget is on, Eva writes `DATA_FORMAT.md` in this folder. Read it before you write a habit file, and follow it.
- **Keep each field that you do not know.** Read the file, change your fields, and write the whole object back.
- **When the person says that they did a habit,** add a check for that day to its file.
- **Before you create a habit file, ask the person once.**

**Not here:**
- The steps of a routine or a training plan → `Methods/`. A habit file can name the method in its `note`.
- A health goal, a measurement or a condition → `Life/Health/`.
- A one-off task or a reminder → the task app or the calendar.
```

### How to detect a vault that has it

The _Their life_ table of the root `AGENTS.md` has no `Life/Habits/` row, and its step 8 of _Where things go_ is "8. About body or mind → `Life/Health/`." `Life/Health/AGENTS.md` sends no habit to `Life/Habits/`. `Life/Habits/AGENTS.md` does not exist, or it differs from the v11 text above. Then the upgrade only records the version.

### What to ask, all in the one message up front

Ask nothing in most vaults. Ask only this, when it applies:

1. When `Life/Habits/AGENTS.md` differs from the v11 text, show the diff, and ask whether to delete it. The default is "keep it".

## v13

- **Version:** 13
- **Date:** 2026-11-22
- **Pull request:** https://github.com/guplem/eva/pull/1033
- **Summary:** Eva checks how serious a source is before she files it as a fact. Your health notes keep only results from a clinic, a doctor, a lab, a measuring device or a validated test. An online quiz goes to your diary as a dated record.
- **Migrations first:**

### What changes, and why

1. **The root `AGENTS.md` gets the rule "Judge the rigor of a source before you file it as a fact".** Add it from `template/` after the rule "When the meaning is unclear, ask" of _Where things go_. Replace the _Not here_ cell of the `Life/Health/` row of the _Their life_ table with the exact text of `template/`: it adds "A result with a weak source, such as an online quiz → `Life/Diary/`." Leave the rest of the file as it is. Why: the rules sent a note to a folder by topic only. So a free online personality quiz and a clinical test looked the same, and a later chat could repeat a quiz result as a fact about the person.
2. **`Life/Health/AGENTS.md` and `Life/Diary/AGENTS.md` point to the rule.** Add the line "This folder needs the strongest source in the vault" from `template/` after the line "A lasting condition" of `Life/Health/AGENTS.md`. Add the line "A result with a weak source" from `template/` after the line "Link what an entry mentions" of `Life/Diary/AGENTS.md`. Leave the rest of both files as they are. Why: an agent that reads only the folder rules must see it too, and the diary rule "A fact that stays true → its folder" must not send a quiz result back to `Life/Health/`.
3. **Nothing moves.** A note that is already in `Life/Health/` stays where it is. The upgrade does not judge old notes. Each other file stays as it is.

### How to detect a vault that has it

The root `AGENTS.md` says "Judge the rigor of a source before you file it as a fact." and "A result with a weak source, such as an online quiz → `Life/Diary/`." `Life/Health/AGENTS.md` and `Life/Diary/AGENTS.md` name the rule. Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each line of _Personal rules_ that says where a test result, a quiz or a measurement goes. The default is "keep it as an exception", with the rule that it overrides.

## v14

- **Version:** 14
- **Date:** 2026-11-25
- **Pull request:** https://github.com/guplem/eva/pull/1078
- **Summary:** Files you need in a hurry on a device without Eva, such as a scan of an ID or an insurance card, go to your cloud drive. So do files that other people open in a shared folder. Quick data that is not secret, such as an IBAN, lives in one text document there, and your notes link it.
- **Migrations first:**

### What changes, and why

1. **The root `AGENTS.md` sends more files to the cloud drive.** Replace the cloud drive row of the table of _Outside the vault_ with the four cloud drive rows of `template/`: big files, a scan needed in a hurry, quick data that is not secret, and a file in a shared place. Add the rule "Some files go to the cloud drive at any size" of `template/` after the rule "Keep a small file, even when the web has a copy". Replace these three sentences with the exact text of `template/`: "Only the size rule sends a file to the cloud drive.", the last sentence of "Small files can live in the vault" and the last sentence of "Decide by group, not by file". Leave the rest of the file as it is. Why: Eva is not reachable from every device, because the web app needs Tailscale and a setup on each one. A person on a borrowed computer or a phone without Eva could not open a scan kept in the vault. And nobody else can open Eva's notes, so a file shared with others had no rule.
2. **`Life/Inventory/AGENTS.md` points to the rule.** Add the line "What is needed in a hurry on a device without Eva lives in the cloud drive" from `template/` before the line "A card gets its own item". Leave the rest of the file as it is. Why: an agent that reads only the folder rules must see it too, or it keeps the scan of a passport beside `Item.md`.
3. **Existing files can follow the rule,** after the person approves. Eva cannot move a file to the cloud drive herself. So list each scan of an ID, a passport, an insurance card or a membership card in the vault. Also list each quick data value that the person wants on a device without Eva, such as an IBAN in an `Item.md`. The person moves each file or value to the cloud drive and gives its link. Then replace the file or the value with that link in its note, and delete the file from the vault. Leave a file in the vault when the person gives no link.
4. **Nothing else moves.** Each other file stays as it is.

### How to detect a vault that has it

The root `AGENTS.md` says "Some files go to the cloud drive at any size" and "A file that other people open or edit in a shared place". `Life/Inventory/AGENTS.md` says "needed in a hurry on a device without Eva". Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each line of _Personal rules_ that says where a scan, a card, an IBAN or a shared file goes. The default is "keep it as an exception", with the rule that it overrides.
2. Each scan and each quick data value of item 3, as one list. The default is "keep it in the vault", so "yes to all" moves nothing. To move one, the person puts it in the cloud drive first, and gives its link in the answer.

## v15

- **Version:** 15
- **Date:** 2026-11-25
- **Pull request:** https://github.com/guplem/eva/pull/1094
- **Summary:** A project can link its own list in your task app, and the things still to do for it go there. When you ask what to do now, Eva checks your free time in the calendar, then asks your task app for the next thing, and prefers your active projects.
- **Migrations first:**

### What changes, and why

1. **The root `AGENTS.md` gets the optional project key `task-app`.** Since v17, `template/` names it `task-app-list`: copy the key with the name that `template/` gives. Add the key line of `template/` after the line `result: ...` in the front matter example of _Projects_. Add the bullet "is the web link to the project's own list in the task app" of `template/` after the bullet "**`result`**". Leave the rest of the file as it is. Why: a person or Eva can open a project's list in the task app in one step. The project card in the web app shows the key as a link with no code change.
2. **The root `AGENTS.md` says where a project's things still to do go.** Add the paragraph "**Things still to do for a project,**" of `template/` after the paragraph that ends "Never edit a clone as part of note work." Why: the vault had no rule for a project's backlog, so each chat chose its own place.
3. **The root `AGENTS.md` says how to answer "what should I do now?".** Add the paragraph "**When the person asks what to do now,**" of `template/` after the line "With no tool for that service" of _Outside the vault_. Why: the answer needs both the calendar and the task app, so it fits only when one rule names both.
4. **Nothing moves.** No project gets the key by the upgrade. The `Life/Cases/` rule that only a `deadline` gets a task stays as it is. Each other file stays as it is.

### How to detect a vault that has it

The root `AGENTS.md` says "is the web link to the project's own list in the task app", "**Things still to do for a project,**" and "**When the person asks what to do now,**". Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each line of _Personal rules_ that says where the things to do of a project go, or how to pick what to do next. The default is "keep it as an exception", with the rule that it overrides.

## v16

- **Version:** 16
- **Date:** 2026-11-26
- **Pull request:** https://github.com/guplem/eva/pull/1096
- **Summary:** Eva knows where each kind of secret goes. The master password and the recovery kit of your password manager go on paper and in an encrypted file in the vault. A secret that you use to log in, to pay, or in a hurry away from Eva goes to your password manager. An example is the recovery codes of an account. Any other secret stays in an encrypted file in the vault.
- **Migrations first:**

### What changes, and why

1. **The root `AGENTS.md` gets the rule "Where a secret goes".** Make these four edits, and leave the rest of the file as it is:
   - Find the rule "**A password or a key of something in the vault,**" in _Where things go_. Replace it with the rule "**Where a secret goes.**" of `template/`. Copy its three questions and the two paragraphs under them.
   - Replace the password manager row of the table of _Outside the vault_ with the exact text of `template/`.
   - Find the sentence "Never store it in the vault instead." under that table. Add the sentence "A secret is the exception" of `template/` after it.
   - Replace the rule "**Secrets** live only in encrypted secret files" of _Working in the vault_ with the exact text of `template/`.

   Why: the old rule sent every key and password to a `.secrets` file. Eva cannot read one, and the person opens one only through Eva's web app. So a secret needed away from Eva was out of reach. The rules named no recovery codes. They also said nothing about the password manager's own recovery kit. Inside the manager, a lost master password locks the kit in too.

2. **`Life/Inventory/AGENTS.md` follows the rule.** Make these two edits, and leave the rest of the file as it is:
   - Find the line "**A key, a password or a PIN goes in a `.secrets` file beside `Item.md`,**". Replace it with two lines of `template/`: "**A secret of the item goes where _Where a secret goes_**" and "**The password manager is an item too.**".
   - Find the line "**What is needed in a hurry on a device without Eva**". Replace its last sentence with the exact text of `template/`.

   Why: an agent that reads only the folder rules must see the rule too.

3. **Existing secrets can follow the rule,** after the person approves. Eva cannot write to the password manager herself.
   - List each `.secrets` file of the vault by its path. Never open or decrypt a secret file: judge by its name and by the note beside it. Name the ones that look like question 2, such as `Wi-Fi.secrets` or `Card.secrets`.
   - Delete a `.secrets` file only when the person names it in the answer. The person must also say that all of its content is now in the password manager. Then write in the note of its item where the secret is now. Name each deleted file in the final review.
   - Keep each other `.secrets` file as it is.
   - Ask where the master password and the recovery kit of the password manager are. They may be only inside the manager. Then tell the person to keep them on paper, and in `Recovery kit.txt.eva-secret` beside the manager's `Item.md`. Also tell the person to keep the vault password on paper with the kit.
4. **Nothing else moves.** A plain `.env` stays as it is. Each other file stays as it is.

### How to detect a vault that has it

The root `AGENTS.md` says "**Where a secret goes.**" and "Does it open or recover the password manager itself?". `Life/Inventory/AGENTS.md` says "**The password manager is an item too.**". Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each line of _Personal rules_ that says where a password, a key, a PIN or a code goes. The default is "keep it as an exception", with the rule that it overrides.
2. Each `.secrets` file of item 3, as one list, by path only. The default is "keep it in the vault", so "yes to all" moves nothing. To move one, the person puts all of its content in the password manager first, and names the file in the answer.
3. Where the master password and the recovery kit of the password manager are. The default is "the person keeps them as they are", so no answer changes nothing.

## v17

- **Version:** 17
- **Date:** 2026-11-29
- **Pull request:** https://github.com/guplem/eva/pull/1145
- **Summary:** The project key task-app is now task-app-list, because it holds the link to the project's own list in your task app, not the name of the app. Each project that has the key keeps its link.
- **Migrations first:**

### What changes, and why

1. **A vault below version 15 does nothing more for v17.** It takes v15 with the texts of `template/`, which name `task-app-list`. Only record the version.
2. **The root `AGENTS.md` names `task-app-list`.** Make these three edits, and leave the rest of the file as it is:
   - In the front matter example of _Projects_, replace the line `task-app: ...` with the line `task-app-list: ...` of `template/`.
   - Replace the bullet "**`task-app`** is the web link" with the bullet "**`task-app-list`** is the web link" of `template/`.
   - In the paragraph "**Things still to do for a project,**", replace `task-app` with `task-app-list`.

   Why: `task-app` alone reads as "which app". The value is the link to the project's own list or group inside the task app.

3. **Each project file changes,** in `Projects/*/AGENTS.md`: in the front matter, rename `task-app:` to `task-app-list:`, and keep its value. Keep the place of the line, and each other key. When a project has both keys with the same value, remove `task-app`. When the values differ, do what the person answered to question 3. Commit the projects in their own group, such as "Rename task-app to task-app-list in each project".
4. **Nothing else moves.** _Personal rules_ stays as it is. Each other file stays as it is.

### How to detect a vault that has it

The root `AGENTS.md` says "**`task-app-list`** is the web link". No front matter of a `Projects/*/AGENTS.md` has a `task-app:` key. Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each line of _Personal rules_ that names `task-app`. The default is "keep it as it is", because the upgrade never changes _Personal rules_. Tell the person the new key name, so they can change the line themselves.
2. Each other note that names `task-app`, such as the text of a project's `AGENTS.md` or a method in `Methods/`. The default is "update it to `task-app-list`".
3. Each project that has both keys with different values. The default is "keep `task-app-list`, and move the `task-app` link to the project's `## Links` section, with a short label".

## v18

- **Version:** 18
- **Date:** 2026-11-29
- **Pull request:** https://github.com/guplem/eva/pull/1148
- **Summary:** You say whether your task app chooses what to do, or Eva does. When the task app chooses, each step of an open case gets a task in it, so the app can propose the step when it is ready. A due day also gets a reminder in your reminder app, some days before. A task app that chooses never reminds of a day.
- **Migrations first:**

### What changes, and why

1. **Make each edit of this entry only when the file lacks its result.** An older entry of this upgrade can copy a text of `template/`, which is the v18 text: v8 for the table of _Outside the vault_, v9 for `Life/Cases/AGENTS.md`, `Life/Inventory/AGENTS.md` and the `Life/Cases/` row of the root `AGENTS.md`, and v15 for the paragraph "**When the person asks what to do now,**". For v15, copy that paragraph with its two bullets and the paragraph "**A thing to do with a due day**". Never add a row, a bullet or a rule a second time.
2. **The root `AGENTS.md` separates a task from a reminder on a day, and says what chooses.** Make these six edits, and leave the rest of the file as it is:
   - In the `Life/Cases/` row of the _Their life_ table, replace "One reminder with a date and nothing else to keep → the task app." with the sentence of `template/`, which names the reminder app.
   - In the table of _Outside the vault_, add the row `| A reminder on a given day | The reminder app |` after the row `| A task | The task app |`.
   - Find the paragraph "**When the person asks what to do now,**". Replace it with the paragraph of `template/` and the two bullets under it: "- **When the task app chooses,**" and "- **When Eva chooses,**".
   - Add the paragraph "**A thing to do with a due day**" of `template/` after those two bullets.
   - In _Projects_, add the sentence of `template/` that starts "It gets a dated reminder" at the end of the bullet "**`deadline`**".
   - In the paragraph "**Things still to do for a project,**", add the sentence "A reminder on a given day always goes to the reminder app." after the sentence that ends "sends them."

   Why: one app rarely does both jobs well. A task app that chooses answers only when asked, so a due day needs a reminder elsewhere. The person knows whether their task app can choose, so they say it once. When the task app chooses, Eva gives its answer as it is. The preference for `active` projects is a ranking, so it now holds only when Eva chooses.

3. **The apps table of _Personal rules_ gets two rows** after its last row: `| The reminder app | not set |` and `| What chooses the next thing to do | not set |`. Write the answers to questions 2 and 3 in place of "not set". Add each row only when the section has that table and no such row. When the table is missing, add nothing, and write it in the report. Change no other line of the section.
4. **`Life/Cases/AGENTS.md` gives each step a mirror task when the task app chooses.** Make these three edits, and leave the rest of the file as it is:
   - In the rule that starts "**`deadline` is a date that someone else set", replace the sentences from "Add one task for it in the task app" to "A step never does." with the whole sentence of `template/` that starts "It gets a dated reminder".
   - In the rule "**After each step,**", replace "Never copy a step into the calendar or the task app." with "Never copy a step into the calendar as an event."
   - Add the two rules "**When the task app chooses what to do,**", with its six bullets, and "**A due day gets a dated reminder:**" of `template/` after the rule "**After each step,**".

   Why: a step never reached the app that tells the person what to do next. v15 kept the rule "Only a `deadline` gets a task." This entry replaces it. With a task app that does not choose, or with none, the steps stay only in the case file, as before.

5. **`Life/Inventory/AGENTS.md` sends a payment reminder to the reminder app.** Replace the line "A single payment reminder → the task app." with "A single payment reminder → the reminder app." Leave the rest of the file as it is.
6. **Nothing moves.** The upgrade creates no task and no reminder. An app outside the vault is in no commit, so `undo` cannot take a task back. No case file changes. Each other file stays as it is.
7. **After `finish`, ask one question:** "Do you want the tasks and the reminders of your open cases now?" The default is "create none". Then Eva creates them the next time that she changes each case. On a yes, follow `Life/Cases/AGENTS.md` for each open case: the mirror tasks only when the task app chooses, and the reminders in the reminder app. Ask first for each app that is still "not set". Tell the person each task and each reminder that you created.

### How to detect a vault that has it

The root `AGENTS.md` says "- **When the task app chooses,**", "**A thing to do with a due day**" and "A reminder on a given day always goes to the reminder app.", and its table of _Outside the vault_ has the row `| A reminder on a given day | The reminder app |`. `Life/Cases/AGENTS.md` says "**When the task app chooses what to do,**" and "**A due day gets a dated reminder:**". `Life/Inventory/AGENTS.md` says "A single payment reminder → the reminder app." The apps table of _Personal rules_ has a row for the reminder app and a row for what chooses the next thing to do, or there is no apps table. Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each line of _Personal rules_ that says where a task, a reminder or a step of a case goes, or what chooses the next thing to do. The default is "keep it as it is", because the upgrade never changes _Personal rules_ and its lines win over the new rules. Name the new rule that each line overrides, so the person can remove a line that the template now says.
2. Which app reminds on a given day. It can be the same app as the task app. The default is "not set": then Eva asks the first time that a reminder matters.
3. What chooses the next thing to do: the task app, when it has a command or a tool that returns the next thing, or Eva. The default is "not set": then Eva asks the first time that the person asks what to do, or before she writes a step of a case.
4. Each other note that says that a step of a case never gets a task, such as a method in `Methods/`. The default is "update it to the new rule".

## v19

- **Version:** 19
- **Date:** 2026-11-29
- **Pull request:** https://github.com/guplem/eva/pull/1152
- **Summary:** Each step of a case keeps the reference of its task in your task app, so Eva always finds the right task. When you ask what to do now, Eva uses only your own lists, not the lists of your projects.
- **Migrations first:**

### What changes, and why

1. **Make each edit of this entry only when the file lacks its result.** An older entry of this upgrade can copy a text of `template/`, which is the v19 text: v9 for `Life/Cases/AGENTS.md`, and v15 or v18 for the paragraph "**When the person asks what to do now,**". Never add a sentence, a key or a bullet a second time.
2. **The root `AGENTS.md` leaves the project lists out of a general question.** In the paragraph "**When the person asks what to do now,**", add the two sentences of `template/` after the sentence that ends "the task app or Eva.": "Leave out each list that a project's `task-app-list` links." and "A project's list counts only when the person asks about that project." Leave the rest of the file as it is. Why: a project's list holds the work of that project. In a general question, it pushed out the person's own things.
3. **`Life/Cases/AGENTS.md` gives each step the key `task`.** Make these four edits, and leave the rest of the file as it is:
   - In the front matter example, replace the line of the step "Take the car to the garage" with the line of `template/`, which has `task: personal/8f3a2c`.
   - Replace "A step can have three more keys:" with "A step can have four more keys:".
   - Add the bullet "`task` is the reference of the step's mirror task in the task app" of `template/` after the bullet "`due-by` is the day to do the step".
   - Replace the whole bullet "The case file holds no link to a task or to a reminder. Find one by its title." with the whole bullet of `template/` that starts "Write `task` in the same change that creates the task."

   Why: a title can change, and two steps can have similar titles. So a search by title can find the wrong task, or none.

4. **After `finish`, ask one question:** "Do you want me to write the reference of each task of your open cases?" The default is "yes". Ask it only when the task app chooses, and Eva can read it. On a yes, for each step without `done-on`, find its task in the task app by its title, and write its reference in `task`. Keep each other key. When you find no task, or more than one, write nothing for that step, and name it to the person.
5. **Nothing else moves.** _Personal rules_ stays as it is. Each other file stays as it is.

### How to detect a vault that has it

The root `AGENTS.md` says "Leave out each list that a project's `task-app-list` links." `Life/Cases/AGENTS.md` says "`task` is the reference of the step's mirror task in the task app". Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each line of _Personal rules_ that says which lists Eva uses when the person asks what to do now. The default is "keep it as it is", because the upgrade never changes _Personal rules_ and its lines win over the new rule.

## v20

- **Version:** 20
- **Date:** 2026-12-01
- **Pull request:** https://github.com/guplem/eva/pull/1163
- **Summary:** The map of your vault gets shorter and easier to read, and a few rules get clearer. The rules for projects get their own file in Projects/. Eva's default style for chat replies gets warmer and shorter, with fewer follow-up questions.
- **Migrations first:**

### What changes, and why

1. **The root `AGENTS.md` above _Personal rules_ becomes the exact text of `template/`.** Fill each placeholder with the vault's own value. This entry replaces that whole part. So skip each edit of an older entry to the part above _Personal rules_. Also skip each check of an older entry's "How to detect" that reads that part: the new text words some of those rules in another way. Why: the map went to every chat with 5,100 words, and it said many rules twice.
2. **_Personal rules_ keeps its text byte for byte.** Still make each addition to it that an older pending entry gives, such as the section itself (v3), the maps app row (v8), and the reminder app row and the row "What chooses the next thing to do" (v18), with the person's answers.
3. **A few rules of the map change:**
   - **What to do now:** Eva finds the one thing that fits best right now, with the tools at hand. She looks only in the lists of the task app that fit the moment, as the calendar, the place and the chat show. A project's list fits when the chat or the calendar is about that project. When the task app chooses, Eva uses its own way to pick only when the app has one.
   - **A task and a reminder:** a task is something to do when there is time, at no set moment. A reminder is something to remember or to do on a given day or at a given time. Something to watch, read or try some day goes to the task app.
   - **No notes app:** a list read on the phone, such as the shopping list, stays in the vault like any other note.
   - **The places that Eva's code reads** are listed, with a rule to keep them at their paths.
   - **_Writing_** covers notes, agent files and commit messages. The style of a chat reply is in `.eva/assistant.md`.
4. **`Projects/AGENTS.md` is new.** Write it with the exact text of `template/`. It holds the project fields, the types, the sections and the rule for things still to do, which the root `AGENTS.md` held before. An older entry that copies the _Projects_ text of `template/` takes it from this file now. When the vault has a file at that path, it is the person's own: ask the person, and merge its lines into the new file. Why: Eva reads the project rules only when she works in `Projects/`.
5. **`.eva/assistant.md` gets the new default style,** after the person approves. Make these changes, and keep each other line:
   - Replace the old "**Keep answers chat-sized:**" line with the new "**No padding.**" line.
   - Replace the old "**Lead with the answer.** Use short sentences and plain words." line with the new "**Lead with the answer.**" line.
   - Replace the old "**Fill gaps when something comes up.**" line with the new one.
   - Add each other line of `template/` that the file lacks: the rest of `## Style`, and "**End with a question only when you need the answer.**" in `## Behaviour`.
   - When a line of the person contradicts a new line, keep the person's line, and do not add the new one.

   Why: replies read like a trusted friend, lead with the answer, and end with a question only when Eva needs the answer.

6. **Nothing else moves.** Each `Life/` folder keeps its rules. Each note stays as it is.

### How to detect a vault that has it

The root `AGENTS.md` says "Each folder in `Life/` and `Projects/` has its own `AGENTS.md`". `Projects/AGENTS.md` exists and says "**`task-app-list`** is the web link". Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each of the person's own lines in the root `AGENTS.md` outside _Personal rules_, as in step 6 of the skill. The default is "keep it in _Personal rules_".
2. Each line of `.eva/assistant.md` that item 5 adds or replaces, as one diff. The default is "yes to each", except a line that contradicts a line of the person: then the default is "keep the person's line".
3. When the apps table of _Personal rules_ names a notes app, which is not "not set": keep sending a list read on the phone many times a week, such as shopping, to that app? The default is "yes": add the line "A list read on the phone many times a week, such as shopping, goes to the notes app." to _Personal rules_.
4. A file that already exists at `Projects/AGENTS.md`, if any. The default is "merge its lines into the new file".

## v21

- **Version:** 21
- **Date:** 2026-12-08
- **Pull request:** https://github.com/guplem/eva/pull/1359
- **Summary:** Eva names each new encrypted file with the .eva-secret end, such as Passport.pdf.eva-secret. Nobody can turn this end off, you can decrypt the file in Files, and it downloads with its own name. Your existing .secrets files stay as they are.
- **Migrations first:**

### What changes, and why

1. **The root `AGENTS.md` names `.eva-secret` files in _Where a secret goes_.** Make these three edits, and leave the rest of the file as it is:
   - In question 1, replace `Recovery kit.secrets` with `Recovery kit.txt.eva-secret`.
   - In question 3, replace `Licence.secrets` with `Licence.txt.eva-secret`.
   - In the paragraph under the questions, add the sentence "To create a secret file, add `.eva-secret`" of `template/` before "Eva encrypts each secret file."
2. **`Life/Inventory/AGENTS.md` follows the rule.** Replace the lines "**A secret of the item goes where _Where a secret goes_**" and "**The password manager is an item too.**" with the exact text of `template/`.

   Why: `*.secrets` is a default pattern, and the person can turn it off in Settings. Then a `.secrets` file saves plain. `*.eva-secret` always applies. Only a `.eva-secret` file has **Decrypt** in Files. A download drops only the `.eva-secret` end, so `Passport.pdf.eva-secret` opens as a PDF on the phone.

3. **Nothing moves.** Each existing `.secrets` file stays as it is. The default pattern still encrypts it. To rename one, the person uses **Rename** in Files, and only replaces `.secrets` with `.eva-secret`, such as `Licence.secrets` to `Licence.eva-secret`. The file keeps its old name sealed inside, so **Decrypt** refuses any other new name. Each other file stays as it is.

### How to detect a vault that has it

The root `AGENTS.md` says "To create a secret file, add `.eva-secret` to the end of the file's full name." `Life/Inventory/AGENTS.md` says `Recovery kit.txt.eva-secret`. Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each line of _Personal rules_ that names a `.secrets` file for new secrets. The default is "keep it as it is", because the upgrade never changes _Personal rules_ and its lines win over the new rule.

## v22

- **Version:** 22
- **Date:** 2026-12-18
- **Pull request:** https://github.com/guplem/eva/pull/1406
- **Summary:** Your reminder app holds only what must happen at a fixed moment. A task keeps its start day and its due day in your task app, and Eva tells you each morning what is due soon. Eva watches each reply that a case waits for, once a day, and tells you when it comes or when it is late.
- **Migrations first:**

### What changes, and why

1. **Make each edit of this entry only when the file lacks its result.** Never add a row, a rule or a key a second time. This entry replaces rules that v18 added. When v18 is still pending:
   - Skip each edit of v18 to "**A thing to do with a due day**", "**A due day gets a dated reminder:**", the sentence "It gets a dated reminder" and the line "A single payment reminder → the reminder app.".
   - Skip each test of its "How to detect" that reads one of these rules.
   - After `finish`, ask its question only about the mirror tasks. Leave out its reminders.
2. **The root `AGENTS.md` keeps three roles apart.** Replace the section from `## Outside the vault` up to `## Where things go` with the exact text of `template/`. Keep each line of the person in that section, as the first question below says. Then make one more edit: in the `Life/Cases/` row of the _Their life_ table, replace "One reminder with a date and nothing else to keep → the reminder app." with the two sentences of `template/`. Leave the rest of the file as it is. The section changes in these ways:
   - The table names a task, a reminder at a fixed moment, and a new row: something that Eva must read or react to later goes to an Eva schedule.
   - **A reminder** is something that must happen at one fixed moment: a given day or a given time. "From Thursday on" is the start day of a task, never a reminder.
   - **A start day and a due day** go in the task app's own fields.
   - **A reminder at a set time keeps its time.** When the reminder app's tool keeps only the day, such as the Google Tasks API, the reminder becomes a calendar event with an alert.
   - **A near due day reaches the person** through Eva's `due-soon` schedule, which lists each morning what is due soon. The old rule "**A thing to do with a due day**" goes. Its reminder before a due day stays only as a fallback: when Eva cannot read the task app's due days, or when the person refuses `due-soon`.
   - **What to do now:** when Eva chooses, she leaves out a task whose start day has not come.

   Why: a due day in the reminder app copied each deadline of the task app. A task that could be done "from day X on" filled the reminder app with things that were not reminders.

3. **`Life/Cases/AGENTS.md` watches a step that waits for someone.** Make these edits, and leave the rest of the file as it is:
   - In the front matter example, replace the line of the step "Get the insurer's answer" with the line of `template/`, which has `watch: bumper-claim-insurer`.
   - Replace "A step can have four more keys:" with "A step can have five more keys:". Add the bullet of `template/` that starts "`watch` is the id of the schedule" after the bullet of `task`.
   - In the rule that starts "**`deadline` is a date that someone else set,", replace the sentence that starts "It gets a dated reminder" with the sentence of `template/` that starts "Eva's `due-soon` schedule warns of it". When v18 is pending, replace instead the sentences from "Add one task for it in the task app" to "A step never does.".
   - In the rule "**When the task app chooses what to do,**", replace its first sentence with the sentence of `template/`, which leaves out a step with `waiting-for`. Replace the bullet "The task depends on the task of each earlier step that it needs." with the bullet of `template/`.
   - Replace the rule "**A due day gets a dated reminder:**" with the two rules of `template/`: "**A due day reaches the person through Eva's `due-soon` schedule:**" and "**A step with `waiting-for` gets a watch, not a task or a reminder.**", with its bullets. When the old rule is missing, add the two rules after the rule "**When the task app chooses what to do,**" and its bullets.

   Why: a task app cannot read the inbox, and a reminder on the chase day only says to look. A watch reads the inbox each day, stays quiet, and speaks when the reply comes or when it is late.

4. **`Projects/AGENTS.md` follows the same model.** In the bullet "**`deadline`**", replace the sentence that starts "It gets a dated reminder" with the sentence of `template/` that starts "Eva's `due-soon` schedule warns of it". In the paragraph "**Things still to do for a project,**", replace "A reminder on a given day always goes to the reminder app." with "A reminder at a fixed moment always goes to the reminder app.".
5. **`Life/Inventory/AGENTS.md`:** replace the line "A single payment reminder → the reminder app." with the line of `template/` that starts "A single payment to make". When v18 is pending, the old line ends "→ the task app." instead.
6. **Nothing moves by itself.** The upgrade creates, moves or deletes no task, no reminder and no schedule before the person answers. An app outside the vault is in no commit, so `undo` cannot take a change back. _Personal rules_ stays byte for byte.
7. **After `finish`, offer the work outside the vault.** Ask one question for each item. Do each item only after a yes:
   - "Shall I create the `due-soon` schedule?" The default is "yes". Follow the `schedule` skill. Skip the question when a schedule with the id `due-soon` exists.
   - "Shall I watch the replies that your open cases wait for?" List each current step with `waiting-for`. Say that each watch costs one model turn a day. The default is "yes". Follow `Life/Cases/AGENTS.md` for each one. When the task app chooses, also offer to complete the mirror task of each such step.
   - "Shall I clean your reminder app?" Read it when Eva has a tool for it. List each reminder that is not a fixed moment: a copy of a due day of a task or of a case step, or a "from day X on". For each one, propose to delete it, or to move it to the task app with its start day or its due day. The default is "show the list, change nothing".

### How to detect a vault that has it

The root `AGENTS.md` says "**A near due day reaches the person without the task app.**" `Life/Cases/AGENTS.md` says "**A step with `waiting-for` gets a watch, not a task or a reminder.**" Then the upgrade only records the version.

### What to ask, all in the one message up front

1. Each line of the person in the section _Outside the vault_ of the root `AGENTS.md`, if any. The default is "keep it in _Personal rules_".
2. Each line of _Personal rules_ that says where a reminder, a due day, a start day or a waiting step goes. Ask also about each line that copies a due day into the reminder app. The default is "keep it as it is": the upgrade never changes _Personal rules_, and its lines win over the new rules. Name the new rule that each line repeats or overrides. Then the person can remove a line that the template now says.
3. Each other note that sends a due day or a "from day X on" to the reminder app, such as a method in `Methods/`. The default is "update it to the new rule".
