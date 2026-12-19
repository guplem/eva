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

Filled in after the sub-agents.
