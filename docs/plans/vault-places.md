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

(Filled after the gap review.)
