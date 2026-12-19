# Plan: the runner of Eva's work (#1415)

Eva gets a runner for her own Things (`.eva/Things/`) on the Things engine. It is built and tested, but turned off. #1417 turns it on and removes the `Scheduler`.

## Design

- `src/core/things/eva-work-runner.ts`: the class `EvaWorkRunner`. Plain code, no tokens.
- A round, on the hub only:
  1. The calendar pass of the person's Things (`Eva.thingCalendarPass`), outside `vault.exclusive`.
  2. When the runner is on: ask the engine for the first Thing of Eva that is ready, run it, complete it on success, and ask again. Stop when none is ready.
- "Ready" is `getBest` of the engine, with no session end, every Need met, no avoided folders and a minimum importance of 0. The engine does not change.
- A Thing that fails is not completed. The round avoids it (`avoidSelecting`). The person gets an alert. The next round tries it again.
- A Thing runs as a scheduled prompt does today: a fresh chat, named after the Thing, with the model of the Thing. The body of the file is the prompt. `[[quiet]]` hides the answer. `[[done]]` completes the Thing for good.
- The round timer replaces `thingCalendarTimer`. Its interval is the person's setting `evaWork.intervalMinutes`, default 10.
- The runner's switch is an option of the core that is off. #1417 turns it on.

## Gaps

1. How is a Thing of Eva "ready"? Which engine call, which session, which Needs?
2. How does the runner execute a Thing? Which seam, and how are `[[quiet]]` and `[[done]]` read?
3. Where do the model and the steps live in a Thing file?
4. What does `[[done]]` do to the Thing?
5. Where does the interval setting live, and is it added now?
6. How is the runner "off", while the calendar pass keeps its timer?
7. Which alert does a failure send, and when does it clear?

## Decisions

1. **Ready.** `ThingsService.nextReady` calls the engine's `getBest`, with no unmet Need, no avoided folder, a minimum importance of 0 and a span of one year. It writes nothing and ignores `Session.md`. The engine does not change.
2. **Run.** The runner reuses the Scheduler's `ScheduledChatStarter`, hoisted in `eva.ts` into one object. The prompt ends with `scheduledRunNote`. A shared helper, `runAnswerMarkers`, reads `[[quiet]]` and `[[done]]` for both.
3. **Fields.** The body is the prompt. The time rule is the engine's own fields. The header key `model` (outside data) picks the model. Text and file steps of a schedule wait for #1417, which converts the schedules.
4. **`[[done]]`.** `ThingsService.completeForGood` adds the completion and ends the Thing: a `total` Thing gets its repetitions set to its completions, any other a finish date now. It is not deleted, so the clean-up never erases it.
5. **Interval.** A new person's setting, `evaWork.intervalMinutes`, default 10, at least 1, applied at once. No migration: a missing key takes its default. The settings page gets its control with #1417.
6. **Off.** The core option `evaWork` is off. A one-minute timer ticks the runner, which runs a round at the start and then once in each interval. A round always runs the calendar pass, outside `vault.exclusive`, and the Things only when the runner is on, on the hub. This replaces `thingCalendarTimer`.
7. **Alert.** `eva_work:<id>` with `evaWorkProblem`. A later success of the Thing clears it.
8. **Safety.** Each Thing runs at most once in a round, so a Thing that stays ready, such as one with no wait, never loops.
9. **Writes.** The real id and the completion go through `vault.exclusive` (the `write` seam). Errors stay with one Thing: it gets an alert, and the round goes on. A run that deletes its own Thing is no failure. The web links of the `eva_work:` alert and the calendar pass that waits for a long run wait for #1417.
