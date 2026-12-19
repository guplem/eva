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

Filled in after the sub-agents look.
