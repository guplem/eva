# Plan: problems and updates apart in the notification center (#1315)

## Goal

A problem has a state (needs you, snoozed, dismissed). An update only needs a read. The center shows them in two tabs, and the home line leads to the problems.

## Changes

### Core

1. `AlertCenter` (`src/core/alerts/alert-center.ts`):
   - A hidden mark gets an optional end time: `snooze(key, until)`. `isHidden` reads the time.
   - `wakeSnoozed()` forgets each mark whose time passed. When its problem is open, it sends the alert again. Eva's background tick calls it once a minute.
   - `show(key)` forgets the mark of an open problem: "Bring back".
   - `markAllRead()` reads the history only. It no longer hides the open problems.
   - `ProblemDetail` gets `snoozedUntil` (optional).
2. `hidden-problems.ts` stores a mark as a level, or as `{ level, until }`. It reads both forms.
3. `machine-reports.ts`: a reported problem carries `hiddenUntil` with `hidden`, so the hub's mark ends with the snooze of the other computer.
4. `eva.ts` and `local-api.ts`: `POST /api/problems/hide` takes an optional `until`. `POST /api/problems/show` brings a problem back. A snooze does not close a plain-history or vault-structure notice: only a dismiss does.

### Web

5. `notification-center.ts`: tabs `problems` and `updates`. `problemGroups` splits problems into needs-you and set-aside. `updateEntries` drops the entries of an open problem, and folds the start entries of an ended problem into its solved entry. `startTab` picks the first tab.
6. `NotificationCenter.tsx`: the two tabs with their counts. Each open problem has its fix, **Remind me tomorrow** and **Dismiss**. The folded "Snoozed and dismissed (N)" list has **Bring back**. The Updates tab keeps the day groups, the details and **Mark all as read**.
7. `nav-visor.ts`: only a problem that needs you changes the face and the line. The state names its link: the center for a problem or offline. `NewChatGreeting.tsx` shows a linked line as a button.
8. `App.tsx`: the bell dot reads the unread updates only. New handlers for snooze and bring back.

### Docs

9. `docs/guide/reference.md`, `README.md`, `docs/design/eve/README.md` where they name the old filters or "Mark as read".

## Gaps

- G1. Can the snooze reach the hub through the machine report without a migration? Decision: yes. `hiddenUntil` is a new optional field, read tolerantly. An older hub ignores it and treats the problem as dismissed, as it does now.
- G2. Does a change to `markAllRead` break another caller? Decision: only the web page calls it (`eva.markNotificationsRead`).
- G3. Is the stored form of `hidden-problems.json` a schema change? Decision: it adds a form and keeps the old one. An older Eva drops a snoozed mark, so the problem only shows again. Not breaking.
- G4. Where does "tomorrow at 09:00" come from? Decision: the page computes it on the device's clock and sends an ISO time. The core caps it at 7 days, so a bad time cannot hide a problem for good.
- G5. Which tests change? Decision: unit tests of `alert-center`, `hidden-problems`, `notification-center`, `nav-visor`, `new-chat`, `machine-reports`, `local-api`; e2e tests of the center near `test/e2e/web-ui.spec.ts:6020`.
