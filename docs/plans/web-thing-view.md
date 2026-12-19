# Plan: the Thing view and the Thing lists in the web app (#1412)

## Goal

The page of a project and the page of a case list their open Things. A control shows the completed ones. A tap on a Thing opens the Thing view, also from the file explorer. In the view, the person edits every field, completes, rejects, deletes and restores the Thing. A blocked Thing says why.

## Parts

1. **Core, `src/core/things/thing-requests.ts`.** Plain functions over `ThingsService` for a front end, with no parsing in the web client:
   - `thingList(service, folder, includeFinished)`: the `ThingView` of each Thing under a folder.
   - `thingDetails(service, reference)`: the `ThingView`, the list of Needs, and the other Things that a dependency can name.
   - `thingFormChanges(service, reference, form)`: a form of texts (dates, durations as minutes, the schedule lines, the Needs, the dependencies) as `ThingChanges`. It uses the readers of `thing-values.ts` and `schedule-text.ts`, the same as `eva things`.
2. **Eva, `src/core/eva.ts`.** Methods that call these functions with `personThings`, and redact the name and the description.
3. **Local API.** `GET /api/things`, `GET /api/things/thing`, `POST /api/things` (new), and `POST /api/things/<action>` for edit, complete, uncomplete, reject, delete and restore. Each answers the new details.
4. **Web client.**
   - `ThingView.tsx`: the state, the block reason, the actions and the form of every field.
   - `ThingList.tsx`: the card with the open Things, a "Show completed" control and an "Add a Thing" button. It opens the view in a dialog.
   - `ProjectPage.tsx` and `LifeView.tsx` (case page) show the card.
   - `FilesView.tsx`: a `.thing.md` file shows the Thing view as its formatted view. Raw still shows the text, and Edit still edits it.
5. **Demo and captures.** The demo vault gets Things in a project and in a case. Scenes capture the list and the view.
6. **Docs.** `docs/guide/reference.md` (what the person sees), `docs/guide/how-eva-works.md` (the routes), the EVE guide for the project and case pages.

## Gaps and decisions

- **Where the view opens from a list.** Decision: in a dialog, a bottom sheet on a phone, so the person stays on the project or case page. The file explorer shows the same component in place of the formatted Markdown (D7).
- **Save per field or one Save.** Decision: one form with a Save button, as the original Thing page. The client sends only the changed fields. The actions (complete, reject, delete, restore) act at once.
- **The reason of a rejection.** Decision: the Reject dialog lists the reasons of the original rejection page. Each reason opens the editor of its field (Needs, duration, importance, frequency, schedule). The changes go with the rejection, through `ThingsService.reject` (D5).
- **Redaction.** Decision: the core redacts the name and the description before they leave it. When the redactor changes one of them, the form shows it read only, as the file explorer does with a hidden secret.
- **A rename.** `edit` renames the file when the name changes. Decision: the answer holds the new path. The file explorer opens the new path.
- **The folder of a list.** Decision: the client sends the vault path of the project folder or the case folder. The core lists the Things below it, with `ThingsService.list({ folder })`.
- **Completed Things.** Decision: hidden by default (D9). "Show completed" also lists the fully finished ones. Deleted Things stay hidden.
- **A Thing in `Life/Things/`.** Out of scope: the home page of #1413 shows the session.
