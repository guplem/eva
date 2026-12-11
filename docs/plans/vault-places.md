# Plan: a lasting warning for missing vault places (#1183)

## Goal

When the vault lacks a place that Eva's code reads, Eva warns until the vault is complete. She offers to create each place, or to choose another location for a movable place. Eva never refuses to work.

## The essential places

- `.eva/` and `Projects/`: fixed.
- The About me note and the 5 Life kind folders: at the paths of the `lifePlaces` setting (#1182).
- A kind whose default folder is missing counts as present when its older folder exists (`olderLifeKindPlaceOf`).
- No other folder of `vaultFolders` is essential.

## Parts

1. **Core check** `src/core/vault/vault-places.ts`: `missingVaultPlaces(vaultPath, places)` returns the missing places, in a fixed order. `createVaultPlaces(vaultPath, places, name)` writes what a new vault has for each missing place, and never overwrites a file.
2. **Problem rule** `vaultPlacesProblem(missing)` in `src/core/alerts/problem-rules.ts`.
3. **Eva** (`src/core/eva.ts`): reports key `vault_places` at start and after each sync step. Each machine reports it for itself, and the machine report does not relay it: the hub sees the same vault. `createVaultPlaces()` writes, saves through the vault sync, and reports again.
4. **API**: `POST /api/vault/places` creates the places. The status lists the problem as for other alerts.
5. **CLI**: `eva vault-places create` calls the API. An Assistant chat runs it.
6. **Chat line**: a new Assistant chat that a person starts gets `[Vault places missing: …]` while a place is missing. The base prompt explains it.
7. **Web**: the notification gets "Create them" and, when a movable place is missing, "Choose another location", which opens the life places card.
8. **Telegram**: the alert gets a "Create them" button (`v:places`).
9. **Setup**: the CLI and the web setup check right after a clone, list the missing places, and offer to create them now. The CLI asks; the web page shows a button. Each also names the setting to choose another location for a movable place.
10. **`vaultFoldersHint`**: say that the person can remove any folder but the essential ones.
11. **Docs**: `docs/guide/reference.md` and `docs/guide/how-eva-works.md`.

## Gaps

- G1: `.eva/` holds the machine reports, which Eva writes at each sync. When does `.eva/` count as present?
- G2: Which machine shows the warning, and does Telegram get it twice through the relay?
- G3: Where does the person's name for the About me note come from?
- G4: How does a create commit: through the vault sync save, or a git commit of its own? And in the setup, before Eva runs with the vault?
- G5: Does the chat line go to every new chat while a place is missing, or once, as the vault structure line?
- G6: A future fixed place must not warn every old vault. How do we tie it to the structure version?
- G7: The route of "Choose another location": which Settings card?

## Decisions

- G1: `.eva/` counts as present when `.eva/assistant.md` exists. Eva writes `.eva/machines/`, `.eva/migrations.json` and the template parts by herself, so the folder alone says nothing. Every chat needs `assistant.md`.
- G1b: the create of `.eva/` writes `assistant.md` and the plugin file. When the vault has no `.eva/migrations.json` and no `.eva/vault-structure.json`, no Eva ever ran on it: the create also writes the new-vault record of each. The hub's template alignment adds the template parts, as for any vault.
- G2: each machine reports `vault_places` for itself. The machine report leaves it out, as it leaves out `vault_structure` (#801). Only the hub runs Telegram, so the phone hears it once.
- G3: the About me note gets "the owner" as the name, the default of the web setup. The chat line tells Eva to fill the note with the `about-me` skill.
- G4: Eva writes inside `vault.exclusive`, then saves through the vault sync. She refuses while an Assistant or Project turn runs, and while a vault upgrade is open. The setup writes the files only: Eva's first save commits them.
- G5: every new Assistant chat that a person starts gets the line while a place is missing. The line is built once per chat (lesson 40). A missing place is a state, not news, and the base prompt tells Eva to name it once in the chat.
- G6: each place has the structure version that brought it: `.eva/`, `Projects/` and the About me note 1, each Life kind 3. A place counts only when the vault's version reaches it. A vault without `.eva/assistant.md` counts as the newest version: no Eva set it up, so it gets the whole layout. A future fixed place gets the version of the upgrade that adds it.
- G7: "Choose another location" opens `{ section: "vault", item: "life-places" }`. The notification's button is "Create them". The Life places card lists the missing places with a "Create them" button too.
- Setup (web): the clone result lists the missing places, and the note after the clone names them and says where to fix them after the restart.
