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

Decision: open.

### Gap 2: the write to a chosen folder

`page-entries.ts` lets Save delete only in the page folders. `createVaultEntry` holds the checks of the Files page.
How does Save write in a chosen folder with the same checks, replace only the older version of the same page, and keep the delete rule?
Can a Project chat save in its project folder, also a chat in a clone?

Decision: open.

### Gap 3: the home of the recent folders

Where does Eva keep the folders of the last saves? The choices: read them from the records of gap 1, a file in the vault, or the storage of the browser.

Decision: open.

### Gap 4: the way from "Tell Eva" to the message box

`PageKeep` reaches only `useChatPages()`. Which pattern of the code puts a text in the message box of the open chat, in a chat with Eva and in a Project chat?

Decision: open.
