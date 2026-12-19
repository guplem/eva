# Cases

A case is a matter with a start and an end that leaves nothing built: a claim, a refund, a sign-up, a party, a trip, a move, a surgery, a therapy, a job application.

**Name:** each case is a folder `Life/Cases/YYYY-MM-DD-name/`, dated on the day it opened. `name` is lowercase, with hyphens. The main file is `Case.md`.

```yaml
---
opened: 2026-05-15
closed: # YYYY-MM-DD, the day the case ended
steps: # while the case is open
  - { step: Send the photos to the insurer, done-on: 2026-05-15 }
  - { step: Get the insurer's answer, waiting-for: The insurer, due-by: 2026-06-01, watch: 3f6c1a2e-5b7d-4e8f-9a10-2b3c4d5e6f70 }
  - { step: "Take the car to the garage, and ask for the invoice", thing: 9d2e4f60-1a3b-4c5d-8e7f-0a1b2c3d4e5f }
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
  - `thing` is the id of the step's Thing in this folder. Only a step for the person to do has it.
  - `watch` is the id of the Thing of Eva that watches a step with `waiting-for`. Only a step with a watch has it.
- **The current step is the first step without `done-on`.** Every open case has one, and it always has `due-by`. When it has `waiting-for`, the case waits for someone. A later step can have no date: the list gives the order. `due-by` is never later than `deadline.date`.
- **Write the steps that are known.** Add a step when it becomes known. The done steps over all the steps show how far the case is.
- **`deadline` is a date that someone else set, where missing it costs money, a right or the event.** Write only the nearest one, and say what is lost in `cost`. List later deadlines in the text. Leave `deadline` empty when nothing is lost by waiting. It gets a Thing, as the rule below says.
- **The event itself is not a field.** A trip, a surgery or a party goes in the calendar, and its date goes in `summary`. Before the event, the steps prepare it. After it, a step is the follow-up, or the case closes.
- **After each step,** set its `done-on`, and update `summary` the same day. Never copy a step into the calendar as an event.
- **Each step for the person to do has a Thing in this folder:** each step without `done-on` and without `waiting-for`. The `things` skill says how to create it.
  - The name of the Thing names the case and the step, such as "Bumper claim: take the car to the garage".
  - The description holds only the step, plus at most one line about the case.
  - `due-by` is the finish of the Thing.
  - The Thing depends on the Thing of each earlier step that it needs. So Eva proposes a step only when it is ready.
  - The case file is the source of truth. Change the Thing in the same turn as its step. Complete the Thing when the step gets `done-on`. Delete the Thing when the step is removed. When the case closes, complete or delete each Thing that is still open.
  - Write `thing` in the same change that creates the Thing. Find the Thing by its id in `thing`, never by its name: a name can change, and two steps can have similar names.
- **The `deadline` gets a Thing too,** with the deadline date as its finish. So the person hears of it even if they do not talk to Eva.
- **A step with `waiting-for` gets a watch:** a quiet Thing of Eva. _Watch a case step_ of the `eva-work` skill says how to write it.
  - Add the watch when the step becomes the current step, and write its id in `watch` in the same change.
  - While no answer comes, the watch sends no message. When the answer comes, Eva records it here, tells the person, and proposes the next step. The person and Eva then write the next step in a chat.
  - From the `due-by` day with no answer, the watch adds a Thing for the person in this folder, with a finish on that day. Then the watch ends, and the step loses `watch`.
  - When Eva cannot read the answer, such as a phone call, the step gets that Thing at once, and no watch.
  - When `due-by` moves, change the watch. When the step gets `done-on`, loses `waiting-for`, or the case closes, delete its watch with `eva things --eva delete <id>`. Find the step's Thing for the person, if any, with `eva things list --folder <this folder> --json`, and complete it.
- **The text under the front matter** links each note that the case is about by its path, such as `Life/Inventory/Car - Example Model - 1234ABC`. Then it holds what happened, one dated line for each event: a call, an email, an answer.
- **Beside `Case.md`:** the evidence, such as photos, emails, forms and receipts.

**Not here:**

- Something built that lasts, such as a hackathon app → `Projects/`.
- A job, a study or a sabbatical → `Life/Periods/`. The application for it is a case.
- A lasting condition → `Life/Health/`. A surgery or a therapy for it is a case.
- A contract that outlives the case → with what it regulates, such as the car.

**Closing:** set `closed`, set `done-on` on each step that was done, remove each step that will never happen, and write the outcome in `summary`. When the case created something that the person has, such as a fund or a new car, create its item in `Life/Inventory/`, and link the case in its text. A general rule that the person learned goes to `Methods/`. Never move or rename the folder.
