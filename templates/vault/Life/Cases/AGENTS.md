# Cases

A case is a matter with a start and an end that leaves nothing built: a claim, a refund, a sign-up, a party, a trip, a move, a surgery, a therapy, a job application.

**Name:** each case is a folder `Life/Cases/YYYY-MM-DD-name/`, dated on the day it opened. `name` is lowercase, with hyphens. The main file is `Case.md`.

```yaml
---
opened: 2026-05-15
closed: # YYYY-MM-DD, the day the case ended
steps: # while the case is open
  - { step: Send the photos to the insurer, done-on: 2026-05-15 }
  - { step: Get the insurer's answer, waiting-for: The insurer, due-by: 2026-06-01, watch: bumper-claim-insurer }
  - { step: "Take the car to the garage, and ask for the invoice", task: personal/8f3a2c }
deadline: { date: 2026-06-15, cost: The right to claim expires } # only when missing a date loses something
aliases: [the bumper claim] # optional: other names that the person uses for the case
summary: Claim for a broken bumper. The insurer has the photos.
---
```

- **A case is open until `closed` has a date.** There is no status key.
- **`steps` lists the steps of the case, in order.** Each step says what to do in `step`. Put a text of a step, such as `step` or `waiting-for`, in double quotes when it holds a comma, a colon or a `#`, or YAML breaks it. A step can have five more keys:
  - `done-on` is the day when the step was done. A step without it is still to do.
  - `waiting-for` names who or what the person waits for, such as the insurer. A step without it is for the person to do.
  - `due-by` is the day to do the step. When the step waits for someone, it is the day to chase them: the day after their answer is due, or two weeks away if nobody gave a date. A blocked step gets a check one to three months away.
  - `task` is the reference of the step's mirror task in the task app, such as `<list id>/<task id>`. Only a step with a mirror task has it.
  - `watch` is the id of the schedule that watches a step with `waiting-for`, such as `bumper-claim-insurer`. Only a step with a watch has it.
- **The current step is the first step without `done-on`.** Every open case has one, and it always has `due-by`. When it has `waiting-for`, the case waits for someone. A later step can have no date: the list gives the order. `due-by` is never later than `deadline.date`.
- **Write the steps that are known.** Add a step when it becomes known. The done steps over all the steps show how far the case is.
- **`deadline` is a date that someone else set, where missing it costs money, a right or the event.** Write only the nearest one, and say what is lost in `cost`. List later deadlines in the text. Leave `deadline` empty when nothing is lost by waiting. Eva's `due-soon` schedule warns of it, as the rule below says, so the person learns of it even if they do not talk to Eva.
- **The event itself is not a field.** A trip, a surgery or a party goes in the calendar, and its date goes in `summary`. Before the event, the steps prepare it. After it, a step is the follow-up, or the case closes.
- **After each step,** set its `done-on`, and update `summary` the same day. Never copy a step into the calendar as an event.
- **When the task app chooses what to do,** each step without `done-on` and without `waiting-for` has a mirror task in it. _Personal rules_ in the root `AGENTS.md` says whether the task app chooses. When it says "not set", ask the person before you write a step. Otherwise, the steps live only in the case file. When the person changes the answer to the task app, create the tasks of each open case.
  - The title names the case and the step, such as "Bumper claim: take the car to the garage".
  - The description holds only the step, plus at most one line about the case and the path of the case.
  - The task depends on the task of each earlier step that it needs. Create the task of a step only when each earlier step that it needs is done or has a task. So the task app proposes a step only when it is ready.
  - `due-by` is the deadline of the task.
  - The case file is the source of truth. Change a task in the same turn as its step. Complete the task when the step gets `done-on`. Update the task when the step or its `due-by` changes. Delete the task when the step is removed. When the case closes, complete or delete each task that is still open.
  - Write `task` in the same change that creates the task. Find the task by its `task` reference, never by its title: a title can change, and two steps can have similar titles. The case file holds no link to a reminder. Find a reminder by its title.
- **A due day reaches the person through Eva's `due-soon` schedule:** the `deadline`, and the `due-by` of a step that is for the person to do. The rule "A near due day" in the root `AGENTS.md` says how. Never put a due day of a case in the reminder app. There are two exceptions: the rule "A reminder before a due day" in the root `AGENTS.md`, and the last bullet of the next rule.
- **A step with `waiting-for` gets a watch, not a task or a reminder.** Eva watches it, because a task app cannot read the inbox. When such a step becomes the current step, create its watch with the `schedule` skill in the same change. Write the schedule's id in `watch`.
  - When Eva can read the reply, such as an email, the watch looks for the reply once a day, and stays quiet. When `due-by` is more than 30 days away, such as for a blocked step, the watch looks once a week. When the reply comes, the watch records it, and gives the next step. On the `due-by` day with no reply, the watch says so, gives the next step, and offers to write to the sender again.
  - When Eva cannot read the reply, such as a phone call, the watch is one message on the `due-by` day. It asks the person, such as "Did the insurer call?".
  - When the step gets `done-on`, loses `waiting-for`, or the case closes, turn its watch off. Then give the new current step its mirror task when the task app chooses, or its watch when it has `waiting-for`.
  - When `due-by` moves, change the watch: its last day and the day in its prompt.
  - When the schedule cannot be written, put a reminder on the `due-by` day in the reminder app instead, and tell the person.
- **The text under the front matter** links each note that the case is about by its path, such as `Life/Inventory/Car - Example Model - 1234ABC`. Then it holds what happened, one dated line for each event: a call, an email, an answer.
- **Beside `Case.md`:** the evidence, such as photos, emails, forms and receipts.

**Not here:**

- Something built that lasts, such as a hackathon app → `Projects/`.
- A job, a study or a sabbatical → `Life/Periods/`. The application for it is a case.
- A lasting condition → `Life/Health/`. A surgery or a therapy for it is a case.
- A contract that outlives the case → with what it regulates, such as the car.

**Closing:** set `closed`, set `done-on` on each step that was done, remove each step that will never happen, and write the outcome in `summary`. When the case created something that the person has, such as a fund or a new car, create its item in `Life/Inventory/`, and link the case in its text. A general rule that the person learned goes to `Methods/`. Never move or rename the folder.
