# Plan: Save of a chat page asks where to keep it (#1379)

## Goal

Save of a chat page opens a chooser. The person picks a folder of the vault, and `.eva/pages/` is the default.
The message after the save offers **Show in Files** and **Tell Eva**.

## Parts

1. **Core.** `savePage` takes an optional folder. With a folder, it writes the page there, and keeps a record that leads the name of the page to the new place. `resolveShownPage` reads the record.
2. **API.** `POST /api/pages/save` takes the folder. A new read gives the suggested folders of a page.
3. **Web.** A chooser dialog with the suggestions and a browse choice (`VaultPicker`, extended). A toast with **Show in Files** and **Tell Eva**.
4. **Skill and docs.** The `show-page` skill, `docs/guide/reference.md`, `docs/guide/how-eva-works.md` and `docs/design/eve/README.md`.

## Gaps

### Gap 1: the record that leads a page to a chosen folder

The stored answer names the scratch path. Today `resolveShownPage` finds the saved file by its name in `.eva/pages/`, with no state.
Which form does the record take, where does it live, and where does it sit in the order of `resolveShownPage`?
The record must travel with the vault. A bad record must never crash Eva, and must never lead a page action to a file that it may not touch.

Decision: see "Decisions" below.

### Gap 2: the write to a chosen folder

`page-entries.ts` lets Save delete only in the page folders. `createVaultEntry` holds the checks of the Files page.
How does Save write in a chosen folder with the same checks, replace only the older version of the same page, and keep the delete rule?
Can a Project chat save in its project folder, also a chat in a clone?

Decision: see "Decisions" below.

### Gap 3: the home of the recent folders

Where does Eva keep the folders of the last saves? The choices: read them from the records of gap 1, a file in the vault, or the storage of the browser.

Decision: see "Decisions" below.

### Gap 4: the way from "Tell Eva" to the message box

`PageKeep` reaches only `useChatPages()`. Which pattern of the code puts a text in the message box of the open chat, in a chat with Eva and in a Project chat?

Decision: see "Decisions" below.

## Decisions

The sub-agents of step 3 agreed on each one.

### Gap 1: the record

- Save to a chosen folder writes one small record for the page: `.eva/pages/<name>.json`, such as `.eva/pages/chart.html.json`. It holds `{ "version": 1, "path": "<vault path>", "savedAt": "<ISO time>" }`.
- One record per page: two computers that save two pages never conflict, and a bad record breaks one page only. The sync commits `.eva/pages/`.
- `resolveShownPage` reads in this order: the scratch file, the file in `.eva/pages/`, the record.
- A page from a record shows with `kept: "note"` and `saved: null`, so Pin stores the path of the file and makes no copy.
- Eva trusts no record. The path must be relative, outside `.eva/`, with a page extension, and it must pass the checks of `[[attach:]]`. A bad or stale record gives "gone", never a crash.
- Each name has one saved place. Save to a chosen folder deletes the copy in `.eva/pages/`. Save to `.eva/pages/` deletes the record.
- Save with no folder, as Pin does, keeps the folder of the record.
- The record is a new stored format with a version. Nothing old changes, so no migration and no breaking mark.

### Gap 2: the write

- `file-browser.ts` exports the checks of `createVaultEntry` as `newEntryPlace`. Save uses them for each folder but `.eva/pages/`.
- The file name is the last part of the page name.
- Save replaces a file only when the record of the page names exactly that path, and it is a plain HTML file. Any other file there stops the save with `file_not_writable`.
- Save deletes only the scratch file, the copy in `.eva/pages/` and the record, through `deletePageEntry`. It never deletes in a folder of the person.
- `Projects/<id>/` is a valid folder. A clone is not.

### Gap 3: the recent folders

- No store. The recent folders are the folders of the newest records, by `savedAt`, at most 5.
- One read, `POST /api/pages/places`, answers the current folder of the page, the project folder of the chat, the recent folders and the favorite folders. The core drops a folder that is gone.

### Gap 4: "Tell Eva"

- `ChatPageState` gets `draftKey`, the id of the shown chat. "Tell Eva" calls `fillSuggestion`, which puts the text after the typed text and sends nothing.
- `tellEvaText` in `page-frames.ts` builds the text, with the full vault path.
