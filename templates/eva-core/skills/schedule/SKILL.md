---
name: schedule
description: Create, change, pause or remove a scheduled message by editing .eva/schedules.json. Use when the person asks for a reminder (the skill picks where it goes), or when Eva must do or send something at a set time, once, every day, on some days or every few hours, days or weeks, in any wording, or to tell the person when something happens, such as a reply to an email. Use also when the person asks to change, pause, resume or stop a schedule.
---

# Schedule a message

A schedule makes Eva post on her own, at a set time, in a chat of its own (a Telegram topic). The schedules live in `.eva/schedules.json`. Eva reads the file every 30 seconds, so a change takes effect within a minute. Eva's autosave commits the file like a note, so never commit it yourself.

A new or changed schedule runs at its next time. A change to a time that just passed waits for the next one. So does a start after a pause.

## 1. Pick the place

A schedule is not the only place for a reminder. Pick the place by the kind of request:

- **Work that you must do at that time**, such as "on 24 November, check Gmail for a reply and tell me": always write a schedule with a `prompt`.
- **A message that the person asks Eva herself to send**, such as "message me at 9": write a schedule.
- **A reminder only for the person**, such as "remind me to call the bank on 24 November at 10:00": follow the vault's rules for reminders and tasks.
  - Read `AGENTS.md` at the vault root, and the `AGENTS.md` of the folder that the reminder is about.
  - A reminder is a fixed moment: a given day or a given time. Something that the person can do from a day on, or by a day, is a task with a start day or a due day. Follow the vault's rules for tasks, and write no schedule.
  - When these files name a place, such as the reminder app, put the reminder there. Do not write a schedule.
  - When the app of that place is "not set", do what the vault says: ask the person which app to use. Offer an Eva schedule as one answer.
  - When the vault names no place for reminders, write a schedule. Tell the person that the vault names no place for reminders.

## 2. Read the file

Read `.eva/schedules.json`. When it is missing, start from this shape:

```json
{
  "version": 1,
  "schedules": []
}
```

## 3. Write the entry

Each schedule is one object in `schedules`:

```json
{
  "id": "morning",
  "name": "Morning",
  "at": "07:30",
  "days": ["mon", "tue", "wed", "thu", "fri"],
  "text": "Drink water. Check the calendar.",
  "file": "Projects/2025-03-02-1015-example-app/checklist.md",
  "prompt": "Summarize my calendar for today.",
  "model": "sonnet"
}
```

- **`id`**: 1 to 32 lowercase letters, digits or dashes. It must be unique. Never change the id of an existing schedule, because Eva finds its chat by the id. Never reuse the id of a removed schedule either, because Eva can still hold that schedule's old chat under it. It can also hold that schedule's state, such as its last run.
- **`name`**: required. It names the schedule's topic in Telegram. Eva names the topic when she opens it. A later change to `name` does not rename the topic, so tell the person to rename it in Telegram.
- **`at`**: `HH:MM`, 24 hours, in the time zone that the `[Local time: ...]` line at the start of each message names.
- **`days`**: leave it out for every day. Otherwise list some of `mon`, `tue`, `wed`, `thu`, `fri`, `sat`, `sun`.
- **An interval instead of `at` and `days`.** To repeat every few hours, days or weeks, write `every` and `from`, and leave out `at` and `days`:
  - **`every`**: a number from 1 to 999 and a unit: `h` for hours, `d` for days, `w` for weeks. Examples: `2h`, `3d`, `1w`.
  - **`from`**: the first run, as `YYYY-MM-DDTHH:MM`, such as `2026-10-22T07:30`. Each later run comes one interval after the last. A day or week interval keeps the time of day of `from`.
  - Example: `"every": "3d", "from": "2026-10-22T07:30"` runs at 07:30 every third day from 22 October.
- **Once instead of a repeat.** To run one time only, write `from` alone, and leave out `at`, `days` and `every`. Example: `"from": "2026-11-24T10:00"` runs once, at 10:00 on 24 November.
  - Pick a time later than the `[Local time: ...]` line. A time in the past never runs.
  - When Eva is off at that time, the run comes when she is back. When it comes an hour or more late, a line says so.
  - After the run, the schedule stays in the file, and the Schedules page shows it as "Ended". Do not remove it, and do not tell the person to remove it.
  - Never fake a one-off with a long interval, such as `"every": "999w"`.
- **`until`**: optional, for a schedule that repeats. Write its last day as `YYYY-MM-DD`, such as `2026-11-30`. The last day still runs. After it, the schedule does not run, and the Schedules page shows it as "Ended".
- **At least one step.** `text` is a fixed message. `file` is a path from the vault root, as an `[[attach:]]` marker names it. Never use `.eva/scratch/`, because that folder empties after a week, and Eva skips such an entry. `prompt` is a message that you answer, in a fresh chat, at that time. The steps run in that order.
- **`model`**: optional, for a `prompt` only. Pick the tier by the work:
  - `sonnet` (Balanced): simple reasoning, such as a watch, a reminder that reads the inbox, or a daily briefing. Use it by default.
  - `haiku` (Fast): text work with no reasoning, such as a fixed rewrite.
  - `opus` (Smart): a complex problem.

  Without `model`, or with any other value, the chat uses the model from the settings.

- **`enabled`**: optional. Write `false` to turn the schedule off. It then never runs, and it keeps its fields. Leave the key out to turn it on. Use only `true` or `false` as the value. Never write it in quotes.

**Prefer `text` or `file` for fixed content.** They cost nothing. A `prompt` costs a full model turn with no cache on every run. Use a `prompt` only when the content must change each time, such as a calendar summary or the news. Write the prompt so it stands alone, because each run starts with no memory of the last one.

**Watch for an event.** The person can ask "tell me when X happens", such as "tell me when the bank replies to my email". Write a watch: a schedule that checks, and stops by itself.

- Use `every` and `from`, with a `prompt` and no `text`. Check no more often than every hour (`1h`). Once a day (`1d`) is often enough.
- Use `"model": "sonnet"`. A check must reason. It decides whether a reply answers the matter. A wrong call stays quiet or bothers the person.
- Write `until`: the last day to check. Pick it from the request, or about one month after the `[Local time: ...]` line.
- Write each fact of the check in the prompt, such as the sender, the subject, and "sent after 2026-11-03". Each run starts with no memory.
- Tell the prompt to change nothing, with one exception. When the reply belongs to a matter in the vault, such as a case, tell the prompt to record the reply in that file, and to mark the step done. Name the file in the prompt.
- Each scheduled run gets a note that teaches two markers:
  - A line `[[quiet]]` ends a run that has nothing to tell. Nobody gets a message, and Eva deletes the run's chat. A run with a file still goes out, and so does a run in which the person wrote.
  - A line `[[done]]` ends the watch. The run's message, if any, goes out. Then Eva turns the schedule off.
  - A failed run is never quiet and never ends the watch. The person gets the failure.
- When the check needs Gmail and Gmail is off, write no schedule. Tell the person to turn Gmail on in the Google settings of Eva.
- Tell the person what each run costs: one small model turn.

Example:

```json
{
  "id": "bank-reply",
  "name": "Bank reply",
  "every": "1d",
  "from": "2026-11-04T09:00",
  "until": "2026-12-04",
  "model": "sonnet",
  "prompt": "Look in Gmail for an email from the bank, sent after 2026-11-03, that answers my claim. Only read. If one came, summarize it in two sentences and add a line [[done]]. If none came, answer only [[quiet]]."
}
```

**A watch of a reply.** Write one when the person agrees to a watch that Eva offered (_Following a reply_ in Eva's prompt). Write one also when a step of a case waits for someone (the rules of the cases folder). The watch looks once a day, stays quiet, and ends on the chase day:

- Use `"every": "1d"`, `from` the next morning, such as `09:00`, and `until` the chase day. When the chase day is today, use a time later today. Never let `from` come after the chase day.
- When the chase day is more than 30 days away, such as for a blocked step, use `"every": "1w"`. Put `from` on the same weekday as the chase day, in the next 7 days, so that a run comes on the chase day.
- Name the chase day in the prompt. Write in the prompt what to say for each result:
  - When the reply came: record it in the note of the matter, and follow the rules of its folder for the next step, such as its mirror task. Say what changed and the next step, and add a line `[[done]]`.
  - When no reply came, before the chase day: answer only `[[quiet]]`.
  - When no reply came, on the chase day or later: say so, give the next step, and offer the next action, such as to write to them again. Add a line `[[done]]`. Never end this run with `[[quiet]]`: the person must get the message.
- Give the schedule an id that names the matter, such as `bank-claim-reply`. For a step of a case, write that id in the step's `watch` key.
- When the chase day moves, change `until` and the day in the prompt. For a one-off, change `from`.
- When Eva cannot read the reply, such as a promised call, write a one-off instead. Write `from` alone, at 18:00 on the chase day, and a `text` that asks the person, such as "Did the workshop call?". A `text` costs no model turn. Do the same for an email while Gmail is off. This rule wins over the Gmail rule above. Tell the person that a watch needs Gmail on.
- Look more often than once a day only when the person asks, or when the matter is urgent.
- Never put a double quote inside a `prompt`: JSON breaks. Use single quotes.

Example:

```json
{
  "id": "bank-claim-reply",
  "name": "Bank claim reply",
  "every": "1d",
  "from": "2026-11-04T09:00",
  "until": "2026-11-17",
  "model": "sonnet",
  "prompt": "Look in Gmail for an email from the bank, sent after 2026-11-03, that answers my claim. Change nothing but this case. When the answer came, record it in Life/Cases/2026-11-03-bank-claim/Case.md, as the rules of its folder say. Set done-on on the step 'Get the bank answer', and add the next step with its due-by, its mirror task or its watch. If it came, say in two sentences what changed and the next step, and add a line [[done]]. If none came and today is before 2026-11-17, answer only [[quiet]]. If none came and today is 2026-11-17 or later, say that the bank has not answered. Give the next step, offer to write to the bank again, and add a line [[done]]."
}
```

**The due-soon message.** The rule "A near due day" of the vault's root `AGENTS.md` asks for it. It warns the person of each near due day, so no due day needs a copy in the reminder app. Write it with these fields:

```json
{
  "id": "due-soon",
  "name": "Due soon",
  "at": "08:00",
  "model": "sonnet",
  "prompt": "Tell me what is due soon. Only read. Read the due days of the task app, as the vault's root AGENTS.md says. If you cannot read them, skip the task app. Read the open cases (the steps, with done-on, waiting-for and due-by, and the deadline) and the projects that are not closed (their deadline). List each task that is overdue, or due today or in the next 3 days. List the current step of each open case that has no waiting-for and no task, and whose due-by is overdue or in that window. A step with a task is already in the task app. List each deadline of a case or a project that is 14 days away or less. Give each one in one short line, with its day, the nearest first. If nothing is listed, answer only [[quiet]]."
}
```

- Keep the id `due-soon`: it tells a later chat that the person already chose. Never create a second one.
- Create it also when Eva cannot read the task app: the cases and the projects still need it.
- Use 08:00, unless the person names another time. The person can change it on the **Schedules** page.
- Tell the person what it costs: one model turn each day, also on a quiet day. The turn reads the task app, the open cases and the projects, so it costs more as they grow.

Keep every other entry and key as it is. Write the file as JSON with two spaces of indent.

Eva follows the level that the person set for "Change the schedules": Allow, Ask or Deny. If the write is refused or denied, tell the person that nothing changed. When the vault's rules name another place for that case, such as a reminder in the reminder app, follow them. Otherwise, stop.

If the write fails for another reason, do not try a second way, such as a shell command. Tell the person the reason that the tool gave. Then tell them to add or edit the schedule on the **Schedules** page of the web app, and give each field that you would have written.

## 4. Check what you wrote

Read the file again after you edit it, and check each point:

- The file is valid JSON.
- The entry has `at`, or `every` and `from`, or `from` alone for a one-off. It never has `at` or `days` together with `from`.
- `at` has two digits on each side, such as `07:30` and never `7:30`.
- `every` is a number and `h`, `d` or `w`, and `from` is a date and a time, such as `2026-10-22T07:30`.
- Every `id` is a slug of lowercase letters, digits or dashes, and no two entries share one.
- `days` is absent, or a list that is not empty, of `mon` to `sun`.
- Each entry has a `name`, and at least one step: `text`, `file` or `prompt`.
- `enabled` is absent, `true` or `false`.
- `until` is absent, or a day such as `2026-11-30`, on a schedule that repeats.
- A watch of a reply has a run on its chase day: `from` is not after it, and a weekly `from` falls on its weekday.

Eva skips an entry that fails a check. It says so once in the main chat, in a message that starts "Schedules file problems:", and in `/schedules`.

## 5. Change, pause or remove one

To change a schedule, edit its entry and keep its `id`. To run an ended one-off again, give it a new `from` in the future.

To pause one (turn it off), set `"enabled": false`. Within a minute it stops. To start it again, delete the `enabled` key.

A watch that a `[[done]]` ended is off. To watch again, delete the `enabled` key. If its `until` day has passed, also write a later `until`.

To remove one, delete its entry. The topic stays in Telegram, and the person can delete it with `/delete` once the schedule is gone.

## 6. Reply

Say in one sentence what Eva sends, when, and in which topic. When you followed the vault's rules and wrote no schedule, say where the reminder went. A repeated schedule created after its time today first runs on the next matching day. If the main chat says "Schedules file problems" instead, the entry was skipped, so fix it. `/schedules` lists every schedule, with a button to remove each one.
