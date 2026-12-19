# Plan: the session on the home page (#1413)

## Goal

The home page shows the Things session: the active Thing and the time left. A tap changes the session, completes or rejects the Thing, asks for another one, or opens its file. A button starts a session with no chat, like the original app. The session is `Life/Things/Session.md`, so a chat and the web app see the same session. No AI turn.

## Parts

1. **Core:** `src/core/things/session-requests.ts`. `sessionCard(things)` reads the session for the home page. `applySessionChange(things, change)` runs one action: `start`, `change`, `next`, `complete`, `reject`, `end`. Both use `ThingsService` only.
2. **Eva:** `Eva.thingSession()` and `Eva.changeThingSession(change)`, under the vault lock, with the redactor.
3. **API:** `GET /api/things/session`, `POST /api/things/session`.
4. **Web:** `ThingsSessionCard.tsx` on the home page, with a start dialog and a session sheet. It reuses `RejectDialog` of `ThingView.tsx`.
5. **Docs:** `docs/guide/reference.md` (the home page), `docs/things-files.md` (the web app writes the session too), `docs/guide/how-eva-works.md` if it lists the Things routes.

## Gaps

- G1. Where the card sits on the home page, with and without widgets, and with a setup blocker.
- G2. How the card sees a session that a chat changed (`eva things` runs in another process).
- G3. After a complete or a reject: pick the next Thing at once, or show a "What is next?" button.
- G4. The start flow: an end time or a length; the Needs; which other settings, and where.
- G5. "Ask for another one": leave out the current Thing, or pick again.
- G6. What the card shows of the old widget (Now, Next, Ready list, groups).
- G7. Need names that the redactor hides: how a choice of unmet Needs comes back.
- G8. The end of a session: ask whether the active Thing is finished.

## Decisions

Three sub-agents (one Opus, two Sonnet) checked each gap against the code, `AGENTS.md`, the original app and the old widget. The owner is away, so each open point follows the milestone decisions (D7, D8, D2) and the issue's "done when".

- G1. In the day panel, the card takes its own row under the greeting, up to 640 px wide. In the greeting row it pushed the header widget aside. With no widgets, it sits under the greeting. It also shows with the engine or restart blocker: it needs no engine. With the vault blocker, it does not show: the session is a vault file.
- G2. No event reaches the page from `eva things`, which runs in another process. The card reads `GET /api/things/session` on open, every 30 seconds while the page shows, when the page shows again, and on a reconnect, as the widget grid does. It counts the time left down between reads.
- G3. After a complete, a reject or a delete of the active Thing, Eva picks the next one at once, while time is left. The issue says "complete or reject the Thing and get the next one", and one tap fewer helps on a phone. The original shows a "What is next?" button instead. The card keeps that button for a session with no active Thing. No engine rule changes (D2).
- G4. The start flow asks for the end as a time of day, as the original's time picker does. A time that has passed means tomorrow. The default is the length of the last session from now, else one hour. It asks which Needs are met, with the last answers. **More settings** holds the avoided folders and their type, the minimum importance as a level, and "start with a short Thing".
- G5. "Another one" calls `pickActive` with the active Thing to avoid. With nothing else, the active Thing stays. The original re-picks with no avoid, which gives the same Thing again for the same input.
- G6. The card face shows the active Thing, how long it has been active, its folder, importance and duration, and the time left (D7: "little more"). The session sheet adds what the old widget shows at its larger sizes: the next Thing and the ready Things, with a count. The ready list keeps only Things whose own state is ready.
- G7. The page gets each Need name redacted. The core maps a name back to the Need whose redacted form it is, and refuses a new name that holds a secret.
- G8. **End the session** asks whether to keep the active Thing (`clearActive: false`) or clear it (`clearActive: true`), as the original asks. It skips the original's optional duration update.
