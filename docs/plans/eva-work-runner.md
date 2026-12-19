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

Filled in after the gap research.
