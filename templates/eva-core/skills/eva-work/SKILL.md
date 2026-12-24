---
name: eva-work
description: Create, change, turn off or remove Eva's own work with `eva things --eva`. Use when Eva must do or send something at a set time, once, every day, on some days or every few hours, days or weeks, in any wording; when the person asks for a message from Eva, or to be told when something happens, such as a reply to an email; or when the person asks to change, pause, resume or stop such work.
---

# Eva's work

A Thing of Eva is work that Eva does by herself, at a set time, in a chat of its own (a Telegram topic). It is a Thing in `.eva/Things/`. Every few minutes (the setting `evaWork.intervalMinutes`, default 10), Eva runs each Thing of hers that is ready. A run can start up to one interval after its time. Eva's autosave commits the files like notes, so never commit them yourself.

Change Eva's work only with `eva things --eva ... --json`. It takes the same commands as the `things` skill: `list`, `show`, `add`, `edit`, `delete`, `restore`, `complete`. Read `eva things --help` for every option.

## 1. Pick the place

- **Work that Eva must do at that time**, such as "on 24 November, check Gmail for a reply and tell me": a Thing of Eva with a prompt.
- **A message that the person asks Eva herself to send**, such as "message me at 9": a Thing of Eva with `--text`.
- **A reminder only for the person**, such as "remind me to call the bank on 24 November": follow the vault's rules for reminders and tasks.
  - Read `AGENTS.md` at the vault root, and the `AGENTS.md` of the folder that the reminder is about.
  - When these files name a place, put the reminder there. A Thing for the person (the `things` skill) is the usual place. Do not add a Thing of Eva.
  - When the app of that place is "not set", ask the person which app to use. Offer a message from Eva as one answer.
  - When the vault names no place for reminders, add a Thing of Eva. Tell the person that the vault names no place for reminders.

## 2. Add the Thing

```
eva things --eva add --name "Morning" --description "Summarize my calendar for today." --model sonnet \
  --repetitions 1 --repetitions-unit any-time --wait 22 --wait-unit hour --schedule "weekdays 07:29-08:30" --json
```

- **`--name`**: required. It is the file name, and it names the topic in Telegram. A later rename does not rename the topic, so tell the person to rename it in Telegram.
- **`--description`**: the prompt, a message that you answer in a fresh chat at that time. Write it so it stands alone: each run starts with no memory of the last one.
- **`--text`**: a fixed message that Eva sends with no model turn.
- **`--file`**: a path from the vault root that Eva sends as a file, as an `[[attach:]]` marker names it. Never use `.eva/scratch/`, because that folder empties after a week.
- **Order of a run:** the text, then the file, then the prompt. A Thing with no prompt only sends, and costs nothing.
- **`--model`**: for a prompt only.
  - `sonnet` (Balanced): simple reasoning, such as a watch, a reminder that reads the inbox, or a daily briefing. Use it by default.
  - `haiku` (Fast): text work with no reasoning.
  - `opus` (Smart): a complex problem.
  - Without `--model`, the chat uses the model from the settings.
- **`--enabled false`**: turns the Thing off. It keeps its fields and never runs. `--enabled true` turns it on. A Thing that you add with `eva things --eva add` is on at once. A Thing that the person adds in the web app is off until they turn it on.
- **`--clear model,text,file`** (on `edit`) removes those fields.

**Prefer `--text` or `--file` for fixed content.** They cost nothing. A prompt costs a full model turn with no cache on every run. Use a prompt only when the content must change each time, such as a calendar summary or the news.

## 3. Write the time rule

Times are in the time zone that the `[Local time: ...]` line at the start of each message names. The engine counts a window only strictly between its start and its end, so start each window one minute before the time. Use these recipes:

| The person wants                    | Options                                                                                                                                                                                                                                             |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every day, or some days, at `HH:MM` | `--repetitions 1 --repetitions-unit any-time --wait 22 --wait-unit hour --schedule "<days> <HH:MM minus 1 minute>-<HH:MM plus 60 minutes>"`. Days: `daily`, `weekdays`, `mon`, `mon,wed`.                                                           |
| Every N hours                       | `--wait <N x 60 - 5> --wait-unit minute --repetitions 1 --repetitions-unit any-time`, and `--start` for the first run.                                                                                                                              |
| Every N days or weeks at `HH:MM`    | The same as the first row, with `--wait <N x 24 - 2> --wait-unit hour` for N days, or `--wait <N x 168 - 2> --wait-unit hour` for N weeks, and a window only on the day (for weeks, the weekday of the first run). Add `--start` for the first run. |
| Once                                | `--repetitions 1 --repetitions-unit total --start <date and time>`. Pick a time later than the `[Local time: ...]` line.                                                                                                                            |
| Until a last day                    | `--finish <the day after the last day>`. The last day still runs.                                                                                                                                                                                   |

- A window that crosses midnight is two windows: the end of one day and the start of the next.
- The wait is a little shorter than the period, so a run that comes late never shifts the next one. The window holds the time of day.
- An hour count that makes whole days, such as 48, uses the days recipe instead of "Every N hours".
- When in doubt, run `eva things --eva show <thing> --json` and check the state of the Thing.
- A one-off that ran is finished. It stays in the list, and the person can delete it. To run it again, give it a new `--start` in the future and complete nothing.

## 4. Watch for an event

The person can ask "tell me when X happens", such as "tell me when the bank replies to my email". Add a watch: a Thing of Eva that checks, and stops by itself.

- Check no more often than every hour. Once a day is often enough: `--wait 22 --wait-unit hour` with a window, as in the table.
- Use `--model sonnet`. A check must reason. It decides whether a reply answers the matter.
- Add `--finish`: the day after the last day to check. Pick it from the request, or about one month after the `[Local time: ...]` line.
- Write each fact of the check in the prompt, such as the sender, the subject, and "sent after 2026-11-03". Each run starts with no memory.
- Tell the prompt to change nothing, with one exception. When the reply belongs to a matter in the vault, such as a case, tell the prompt to record the reply in that file, and to mark the step done. Name the file in the prompt.
- Each run gets a note that teaches two markers, and what to do after a refused action:
  - A line `[[quiet]]` ends a run that has nothing to tell. Nobody gets a message, and Eva deletes the run's chat. A run with a file still goes out, and so does a run in which the person wrote.
  - A line `[[done]]` ends the watch. The run's message, if any, goes out. Then Eva completes the Thing for good.
  - A failed run never ends the watch. The person gets an alert, and the Thing waits for the next round. A run that failed before it did anything leaves no chat.
  - An action that needs the person's yes, such as a Gmail send, waits for their tap for hours, not minutes. When nobody taps, the run says what it did not do and shows the draft.
- When the check needs Gmail and Gmail is off, add no Thing. Tell the person to turn Gmail on in the Google settings of Eva.
- Tell the person what each run costs: one small model turn.

Example:

```
eva things --eva add --name "Bank reply" --model sonnet --start 2026-11-04T09:00 --finish 2026-12-05 \
  --repetitions 1 --repetitions-unit any-time --wait 22 --wait-unit hour --schedule "daily 08:59-10:00" \
  --description "Look in Gmail for an email from the bank, sent after 2026-11-03, that answers my claim. Only read. If one came, summarize it in two sentences and add a line [[done]]. If none came, answer only [[quiet]]." --json
```

**When the person agreed to a watch that Eva offered** for a reply (_Following a reply_ in Eva's prompt), prefer one check on a date: a one-off with a prompt. Tell the prompt what to say in each case:

- When the reply came: what changed, and the next step.
- When no reply came: that no reply came, and an offer of the next action, such as a reminder. Never end this run with `[[quiet]]`: the person must get the message.

For a promised call, use `--text` that asks the person, such as "Did the workshop call?". Use a watch that repeats only when the reply is urgent.

## 5. Watch a case step

A step of a case that waits for someone gets a quiet watch (the rules of `Life/Cases/`). The watch only watches. It never sends a message while nothing happens. On the chase day (the step's `due-by`) with no answer, it adds a Thing for the person in the case folder, and ends. From then on, the step is in the person's Things and in the due-soon notice.

- **Add the watch** when a step with `waiting-for` becomes the current step: you write it, or the step before it gets `done-on`. Write its `id`, from the JSON answer, in the step's `watch` key in the same change.
- **When Eva can read the answer,** such as an email while Gmail is on, add a watch with the recipe of section 4 and these options:
  - `--start` the next morning.
  - `--finish` 8 days after the chase day. So a missed run on the chase day gets another chance. The `[[done]]` run ends the watch before that.
  - Once a day: `--wait 22 --wait-unit hour --schedule "daily 08:59-10:00"`.
  - When the chase day is more than 30 days away, such as for a blocked step, once a week: `--wait 166 --wait-unit hour --schedule "<day> 08:59-10:00"`. `<day>` is the weekday of the chase day, such as `tue`. Put `--start` on the first such weekday from tomorrow on, so a run comes on the chase day.
- **Write the prompt for three results.** Name the case file, the step, the party, the chase day and each fact of the check. Tell the run to change nothing but the case file and the one Thing below:
  - The answer came: record it in the case file, as a dated line. Set `done-on` on the step, and remove its `watch` key. Do not write the next step: its task, reminder or watch needs a chat with the person. Say in two sentences what changed, propose the next step, and add a line `[[done]]`.
  - No answer, before the chase day: answer only [[quiet]].
  - No answer, on the chase day or later: run `eva things list --folder <case folder> --json`. When no open Thing has the name of the chase Thing, add it with `eva things add`, in the case folder, with a finish on the chase day. Name it after the step, such as "Chase the bank about the claim". Remove the step's `watch` key. Then answer only [[quiet]] and a line [[done]]. When a command fails, say why, and add no marker.
- **Never send an email** to the party from a watch. Draft it, and propose it as the next step: a send needs the person's yes.
- **When Eva cannot read the answer,** such as a promised call, or an email while Gmail is off, add no watch. Add the chase Thing for the person at once, with `--start` and `--finish` on the chase day. It costs no model turn. When the cause is Gmail, tell the person that a watch needs Gmail on.
- **When the chase day moves,** change `--finish` of the watch and the day in its prompt.
- **When the step ends** (it gets `done-on`, loses `waiting-for`, or the case closes), delete its watch with `eva things --eva delete <id>`. Find the chase Thing, if any, with `eva things list --folder <case folder> --json`, and complete it.

Example, for a chase day of 2026-11-17:

```
eva things --eva add --name "Bank claim answer" --model sonnet --start 2026-11-04T09:00 --finish 2026-11-25 \
  --repetitions 1 --repetitions-unit any-time --wait 22 --wait-unit hour --schedule "daily 08:59-10:00" \
  --description "Look in Gmail for an email from the bank, sent after 2026-11-03, that answers my claim. Change nothing but Life/Cases/2026-11-03-bank-claim/Case.md and the Thing below. If the answer came, add a dated line about it to that file, set done-on on the step 'Get the bank answer', and remove its watch key. Do not write the next step. Say in two sentences what changed, propose the next step, and add a line [[done]]. Never send an email. If none came and today is before 2026-11-17, answer only [[quiet]]. If none came and today is 2026-11-17 or later, run: eva things list --folder Life/Cases/2026-11-03-bank-claim --json. If no open Thing is named 'Chase the bank about the claim', run: eva things add --folder Life/Cases/2026-11-03-bank-claim --name 'Chase the bank about the claim' --finish 2026-11-17T20:00 --json. Remove the watch key of the step. Then answer only [[quiet]] and a line [[done]]. If a command fails, say why, and add no marker." --json
```

## 6. Change, turn off or remove one

- To change a Thing, run `eva things --eva edit <thing> [options]`. Keep its name and id.
- To turn one off, run `eva things --eva edit <thing> --enabled false`. To turn it on, use `--enabled true`.
- **The morning briefing** is the Thing `morning`. Its description is the whole prompt that runs each morning. Its header key `standard: morning-briefing` marks that the text came from Eva: each update of Eva brings the newest standard text, and asks first when the person changed it. To change its time, give it a new `--schedule` with the recipe of the first row of the table, such as `"daily 07:29-08:30"` for 07:30. Keep its other fields. To change what it does, edit the lines of its description that the person names. Keep the other lines.
- To remove one, run `eva things --eva delete <thing>`. Confirm first. `restore` brings it back within 30 days. The topic stays in Telegram, and the person can delete it with `/delete`.
- A watch that a `[[done]]` ended is complete. To watch again, make a new Thing.

## 7. Permission and failure

Eva follows the level that the person set for "Change Eva's work": Allow, Ask or Deny. If a command is refused or denied, tell the person that nothing changed, and stop.

If a command fails for another reason, do not try a second way, such as editing a file in `.eva/Things/` by hand. Tell the person the reason. Then tell them to add or edit the Thing on the **Eva's work** page of the web app, and give each field that you would have set.

## 8. Reply

Say in one sentence what Eva sends, when, and in which topic. When you followed the vault's rules and added no Thing of Eva, say where the reminder went. A run can start up to one interval after its time. `/evawork` in Telegram lists Eva's work, with a button to remove each one.
