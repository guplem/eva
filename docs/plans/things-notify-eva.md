# Plan: a change from `eva things` reaches the running Eva at once (#1426)

## Motivation

`eva things` runs `ThingsService` in its own process. The running Eva hears of a change only at her periodic pass, up to 10 minutes later. A chat that creates a narrow Thing for a moment 5 minutes away gets its calendar event too late (D11). The open web app shows an old list or session until it reads again (D7).

## Approach

1. **The command tells Eva what it changed.** `eva things` keeps doing the work in its own process, with the same `ThingsService` (D6). After a change, it posts the changed Thing paths, and whether the session changed, to the local API of the running Eva: `POST /api/things/changed`. With Eva stopped, it posts nothing. A failed post changes nothing in the output: the periodic pass catches up.
2. **Eva reacts as for her own change.** The new `Eva.thingsChanged` reads each Thing again and gives it to the calendar sync, on the hub, as the `onChange` of `personThings` does. It then tells each open page.
3. **Each open page hears of it.** A new page event, `things_changed`, goes on the event socket. Eva sends it after a change from the command, the web app or a chat. The session card, the Thing list and the Thing view read again.

## Gaps

- G1. Send each operation through the API, or keep the work local and notify?
- G2. A satellite: which Eva gets the notice?
- G3. The shape and the name of the page event.
- G4. Does Eva also send the page event for a change of her own (web app, session)?
- G5. Can the Thing view read again without losing a form that the person types in?
- G6. Errors and timeout of the post.
- G7. Who may call the route, and which paths it takes.

## Decisions

Three sub-agents (2 mid-tier, 1 top-tier) looked at every gap together. They agree on each answer.

- G1. Keep the work in the command, then post a notice. The command "needs no running Eva" (`things-command.ts` header). The API would make it wait on `vault.exclusive`, behind each git step, and need a second path for a stopped Eva (D6). The command collects the paths through the `onChange` of its own `ThingsService`.
- G2. The Eva of the same machine gets the notice (`runningClient`). Only the hub writes calendar events (#1414). A satellite only tells its pages. The hub sees the change after the vault sync, at its next pass. This is a known limit, as for a change in the web app of a satellite.
- G3. `{ kind: "things_changed" }` in `src/core/things/things-changed.ts`. Eva keeps a listener set, `onThingsChanged`. Each page socket subscribes, as for `unsentTexts`. The terminal chat socket does not. The web client fans it out with a listener set, as `onReconnect` does.
- G4. Yes. `onChange` of `personThings` sends it, and a new `onSessionChange` option of `ThingsService` sends it for the session file and the Needs list.
- G5. The view reads again. While the form is unsaved, it keeps the form and shows the existing "changed, load again" problem.
- G6. A best-effort post, as `isAnswering` does: a short timeout, every error swallowed, nothing printed. `runThings` becomes async. `runCli` already awaits it.
- G7. The usual login check (token or device cookie). A zod schema caps the list. Eva trusts no path: `ThingsService.get` finds only Things that it read in the vault, so an unknown or outside path changes nothing.
