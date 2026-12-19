---
name: vault-upgrade
description: Move the vault to a newer vault structure, with the person, in one sitting. Use when a message says that a newer vault structure is available, or when the person asks to upgrade or update the structure of the vault, in any wording. Also use it to finish, drop or undo a vault upgrade.
---

# Upgrade the vault structure

An Eva update never changes the structure of a vault. This skill does, with the person. It works in one sitting: you read and plan first, then ask every question in one message, then work with no interruption, then ask for one final review.

`CHANGELOG.md`, in this skill's folder, lists each structure version: what changes and why, how to detect a vault that has it, and what to ask. `.eva/vault-structure.json` records the version of the vault. A vault with no record follows version 2. The folder `template/` holds the newest template texts, and `shipped/<path>/NN.md` holds every version of the replaced files that Eva ever shipped.

## Rules

- Change nothing before the person answers your one message and `eva vault-upgrade start` succeeds, except when the vault already has every change (step 1). Then change the vault only on the upgrade branch.
- Never touch the `## Personal rules` section of the root `AGENTS.md`. Keep it byte for byte. You may only add what a CHANGELOG entry says: a missing apps table at the end of the section, or a missing row at the end of that table.
- Lose nothing. Each file of the inventory is kept, moved, merged, or deleted with the person's yes. Each fact of a file that you rewrite goes to its new place before you rewrite the file. A note merged into _Personal rules_ keeps each of its facts.
- Move each note with `git mv`, so it keeps its history. Never copy and delete.
- Commit each group of changes in its own commit. Name only the paths that you wrote or moved, and for a move both the old and the new path: `git commit -m "<group>" -- <paths>`. Other chats can write notes meanwhile, and Eva keeps them apart.
- Before each commit, run `git branch --show-current`. When it does not name the upgrade branch, stop and tell the person.
- Never `git add` a file that the sync kept out, such as a plain `.env` with a token. `finish` refuses a branch with a secret in plain text.
- Never decrypt a file because of a move. A secret file stays encrypted when `git mv` moves it.
- Never edit `.eva/vault-structure.json`. `finish` records the version.
- Never delete a folder before you list its git-ignored files: `git status --ignored -- <folder>`.
- Ask nothing after the up-front message, except the final review, and a question that a pending entry gives for after `finish`. Write what you cannot decide in the report instead.
- Do only the work that the pending entries list. Skip each step below that no pending entry needs. For example, when no entry moves a note, do not plan moves, and when an entry replaces only part of a file, leave the rest of the file as it is.

## 1. Read and plan, with no change

1. Read `.eva/vault-structure.json` and `CHANGELOG.md`. Take every entry newer than the vault's version, oldest first. Read them all before you plan: a newer entry can withdraw an older one, as v12 withdraws v11. Then the newer entry says what to do.
2. Check what `start` needs, so the person does not answer for nothing: this computer is the hub and the vault sync is on (`eva status`), no branch `upgrade-v*` exists (`git branch --list "upgrade-v*"`), and `.eva/migrations.json` lists each id of the entry's "Migrations first" line. When one fails, tell the person what to do, and stop.
3. For each entry, check "How to detect a vault that has it". When the vault already has every change, tell the person, run `eva vault-upgrade start`, then `eva vault-upgrade finish`, and stop: only the record changes.
4. List every file: `git ls-files`, and the git-ignored ones with `git ls-files -o -i --exclude-standard --directory`. Leave out `.eva/scratch/`, `Scratch/` and `Projects/*/repos/`.
5. Read each file and decide its place in the new structure, by the root `AGENTS.md` and the `AGENTS.md` of each `Life/` folder in `template/`. A knowledge note or folder goes where the root table says. A note that mixes kinds splits by section: `git mv` it to the place of its main section, then move each other section out. An emptied note follows the deletion rule. Note the likely duplicates: the same content, the same title, or the same first paragraph. When your engine has subagents, give them the files in batches, with those rules. Otherwise, work in batches in this chat.
6. For each replaced file (root `AGENTS.md`, `README.md`, `.eva/assistant.md`, `Life/About me.md`), find the person's own lines:
   - Compare the file with each shipped version: `git diff --no-index --stat <shipped file> <vault file>`. Take the version with the fewest changed lines. The vault's first commit, "Start the vault from Eva's template", is a second source.
   - A placeholder of a shipped text, such as `{{name}}`, `{{nameInQuotes}}`, `{{notesLanguage}}` or `{{topics}}`, matches any value.
   - A line that no shipped version has is the person's own. A file that matches no version at all is all the person's own: sort each of its lines.
   - An own line that the newest template in `template/`, Eva's base prompt or a `Life/*/AGENTS.md` already says: propose to leave it out. An own line that contradicts a rule of the newest template: name the rule, and propose to keep it as an exception. A rule about the old `Scratch/` is kept only pointed to `.eva/scratch/`. Never for an existing `## Personal rules` section: it stays as it is.
7. Find each other matter that the entry's "What to ask" list names, such as the facts of About me that leave it, a changed copy of one of Eva's skills in `.eva/skills/`, a person's own file at a path that the new template writes, and each stored path that a move breaks in `.eva/widgets.json`, `.eva/secret-files` or the `file` key of a Thing of Eva in `.eva/Things/`.

## 2. Ask everything in one message

The person already asked for the upgrade, through the button, the notification or their own words. So this message is the only question round: no "shall I start?" before it. Say in two or three sentences what changes and why. Then ask each question of the entry's "What to ask" list, numbered, each with a default, so the person can answer "yes to all":

- Show each of the person's own lines in a replaced file as a diff against Eva's shipped text, with the default "keep it in <place>". For a line that the newest template already says, the default is "leave it out", with the rule that says it. For a line that contradicts a rule of the newest template, the default is "keep it as an exception to <rule>".
- Yolo mode "yes": you decide where each file goes, alone. "No": the whole move plan follows in this message, grouped by target folder, with each split note and each knowledge note or folder that moves, for the person's approval.
- For About me's facts, say which ones you cannot write, such as for a contacts app that you cannot reach: they stay in About me until the person adds them there.
- Show the diff of a changed copy of one of Eva's skills.
- For each likely duplicate, propose which copy stays. The lines that only the other has merge into it.
- List each other note that mentions `Scratch/` (not a replaced file, not an existing `## Personal rules` section), with the default "point it to `.eva/scratch/`". A dated record, such as a diary day or meeting notes, stays as it is.

In yolo mode, still ask every other question. Never decide a deletion or a person's own line alone.

## 3. Start

After the answers, run `eva vault-upgrade start`. It refuses on a satellite computer, with the sync off, while another upgrade is open, or when the vault cannot sync. Then tell the person its reason, and stop. When it works, it prints:

- the backup tag, such as `before-v3`, on the remote too;
- the branch, such as `upgrade-v3`, in the vault folder. The sync waits until `finish` or `drop`;
- the inventory: one line for each file, with its kind (`tracked`, `untracked` or `ignored`), its git hash and its path;
- where to write the report, and where to list each git-ignored file that you move. Both are in `.eva/scratch/vault-upgrade/`, which git ignores.

## 4. Work without interruption

Compare the inventory that `start` printed with your plan. Place each file that came in since your plan by the same rules, and list it in the report.

1. Make every edit of Eva's work first, while the person is still here: each change asks them. Edit the `file` key of a Thing in `.eva/Things/` with `eva things --eva edit <thing> --file <path>`. Make the edits of `.eva/secret-files` and `.eva/widgets.json` too. Commit these files in their own group.
2. File the facts of About me where the person said, in their own commit: merge diet and allergies into `Life/Health/Allergies and Diet.md`, or create it from `template/` when it is missing; write sleep, each person and each date in their places. A fact that you cannot place stays in About me.
3. Write the new skeleton with the exact texts of `template/`: each `Life/<folder>/AGENTS.md`, the root `AGENTS.md`, `README.md`, `.eva/assistant.md` and `Life/About me.md`. Fill each placeholder with the vault's own value. In About me, keep the vault's value of every identity field (such as `name`, `givenName`, `aliases`, `pronouns`, `birthDate`, `contact`, `places`, `languages`) and its `lastLocation` exactly as they are: never empty one. When a pending entry renames or moves a field, such as `nickname` or `region` in v7, write the value at its new place, as the entry says. Put back the lines that the person chose to keep, where they said. Keep the existing `## Personal rules` section as it is, plus only what a pending entry adds to it.
4. Move the notes, one commit for each group, such as "Move the car to Life/Inventory". Fix each link that a move breaks. When a job's or study's record leaves its project, say where it is in the project's `AGENTS.md`. Point each instruction in `.eva/skills/` that reads or writes `Scratch/`, and each note that the person said yes to, to `.eva/scratch/`. Keep a link to a file that still sits in the old `Scratch/`.
5. Make the edits of the notes that a pending entry lists, such as a renamed key in each project or a new list in each case. Commit each kind of note in its own group, such as "Give each case its steps".
6. Move each git-ignored file where the person said. Write each move as one `<from><TAB><to>` line in the list that `start` named, so `drop` and `undo` can move it back.
7. Delete only what the person approved.
8. Run `git status`. Commit your own work that is left: nothing that you staged or deleted may stay uncommitted, or `finish` and `drop` stop and name it. A file that you did not write stays as it is: Eva commits it apart as a note written meanwhile.

## 5. Check and report

Check the result against the inventory:

- Each line of the inventory is kept, moved, merged, edited as an entry says, or deleted with the person's yes. No file is lost or orphaned.
- Each link that worked before still works.
- Each git-ignored file is where the person said.
- Each secret file still matches a pattern of `.eva/secret-files` or the defaults. A moved secret file still names its old path inside, and opens as before. List each one.
- Each test of "How to detect a vault that has it" passes on the branch. Name each one that fails in the summary, with its paths and a fix to propose. The person decides.

Write the report to the path that `start` printed: each file and what happened to it, each own line that you left out, each link that you fixed, and what the person must do. That is: each widget that needs a new approval, and each fact for an app that you cannot reach, such as a birthday for the contacts app.

## 6. The final review

Show the person a short summary, the report path, and `git log --stat <default branch>..HEAD`. Ask for their yes. Then:

- On a yes, run `eva vault-upgrade finish`. It commits the notes written meanwhile and names them, merges the branch, records the version, syncs again and pushes. When two versions of a file met, it keeps both, the other one in a copy beside the file, and names each copy. Merge each copy with the person, then delete it. Then ask each question that a pending entry gives for after `finish`.
- To leave the upgrade, run `eva vault-upgrade drop`. The vault is as it was, plus the notes written meanwhile. The backup tag stays. A copy works as for `finish`.

## Later

- **Undo:** when the person asks to go back after the merge, run `eva vault-upgrade undo` on the hub. The vault is as before the upgrade, plus the notes written since. The Settings card offers the upgrade again.
- **An open upgrade in a new chat:** when the person asks to finish or drop an upgrade that an earlier chat started, run `git status` first. The earlier chat may have stopped halfway: commit its half work as its own group, or put it back with `git checkout -- <path>` and `git restore --staged <path>`. Ask the person which, when it is not clear. Then run the command. To start again, run `drop`, then start from step 1.
