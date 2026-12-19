# Plan: the Thing view and the Thing lists in the web app (#1412)

## Goal

The page of a project and the page of a case list their open Things. A control shows the completed ones. A tap on a Thing opens the Thing view, also from the file explorer. In the view, the person edits every field, completes, rejects, deletes and restores the Thing. A blocked Thing says why.

## Parts

1. **Core, `src/core/things/thing-requests.ts`:** `thingList`, `thingDetails`, `thingFormChanges`, `applyThingChange`, and the redaction of a view.
2. **Eva, `src/core/eva.ts`:** `thingList`, `thingDetails` and `changeThing`, with `personThings`, under the vault lock.
3. **Local API:** `GET /api/things`, `GET /api/things/thing` and `POST /api/things/change`.
4. **Web client:** `ThingList.tsx` on the project and case pages, `ThingView.tsx` as the formatted view of a `.thing.md` file in Files, and `thing-form.ts` for the words and the form.
5. **Demo, tests and captures:** demo Things, `test/e2e/things.spec.ts`, the shadow check, the EVE guide captures.
6. **Docs:** `reference.md`, `how-eva-works.md` and the EVE guide.

## Gaps and decisions

Three sub-agents checked each gap against the code and the milestone decisions.

- **Where the view opens from a list.** Decision: a tap opens the Thing in Files. The EVE guide opens an edit as a page (Details of a project, the edit page of a schedule), and the original app opens a page. One component, deep links and Back come with it (D7).
- **Save per field or one Save.** Decision: one form with a Save button, as the original Thing page and the schedule edit page. The client sends only the changed fields. The actions act at once.
- **Lost updates.** Decision: each change names the file version, as a save in Files does. A newer file answers `file_changed`, and the view offers Load again.
- **The state on a page.** Decision: the page leaves out the time left in the session. With no session, every Thing would read "no time". The home page of #1413 shows the session.
- **A Thing blocked by a Need.** The engine has no block reason for a Need. Decision: the view names each Need of the Thing that the session marks as not met.
- **The reason of a rejection.** Decision: the dialog lists the 7 reasons of the original rejection page. Each opens the field that it changes. "It is no longer needed" offers Complete and Delete. The changes go with the rejection, through `ThingsService.reject` (D5).
- **Redaction.** Decision: the core redacts the name, the description and the names of other Things. A text that the redactor changes is read only, and the core refuses a change to it.
- **A rename.** `edit` renames the file. The answer holds the new path, and Files opens it.
- **The folder of a list.** Decision: `project.vaultFolder`, and the folder of the case main file. A project outside the vault has no card.
- **Completed Things.** Hidden by default (D9). "Show completed" also lists the fully finished ones. Deleted Things stay hidden.
- **How the list learns of a change.** No event tells the web app that a vault file changed, and event kinds are a stored schema. Decision: the list reads again when it opens, and the version check stops a lost update. #1426 covers changes from `eva things`.
- **One set of checks for the command and the web app (D6).** Decision: both use the readers of `thing-values.ts` and `schedule-text.ts`. The command keeps its option words and its own messages, so its tests and its `--json` stay.
- **A Thing in `Life/Things/`.** Out of scope: the home page of #1413 shows the session.
