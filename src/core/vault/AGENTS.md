# Vault sync

- `VaultSync` runs one operation at a time, in a queue. Its parts, such as `VaultCommits` and `VaultRemote`, have no queue. So only `VaultSync` calls them.
- Write a file of Eva's own, such as the last location, inside `exclusive`. A pull or a save moves and merges files, and can lose a write of the same moment.
- Inside `exclusive`, never wait for an operation that uses the queue, such as `save` or `exclusive`. The queue then waits for itself for ever. `runGit` does not use the queue, so it is safe there.
- Never let sync enter `Projects/*/repos/`.
- Never lose a change in a conflict. Never commit conflict markers, and never drop the stash.
- When the secret scan flags a file, commit the other files and leave that file out. Never let the scan block the whole commit.

# Template alignment

- Add each new skill of Eva to `eva-core`, not to `templateParts`.
- Change a template part freely: the record keeps the hash of each version that Eva wrote.
- `.eva/AGENTS.md` is a template part: it describes only Eva's own folder, so it is true in every vault.
- Never make the root `AGENTS.md` or a `Life/` rule file of `templates/vault/` a template part: alignment would change the structure of every old vault. A change to the structure of one needs a matching `vault-upgrade` CHANGELOG entry (#773).
- A change to the words of the root `AGENTS.md` that leaves the structure as it is needs no new version. Commit it, then run `bun run scripts/vault-template-history.ts` in a full clone, not a shallow one: a shallow clone drops the older shipped texts.

# Encrypted files

- Treat a release that takes out a default secret pattern as a breaking change: mark it with `!`. Move the pattern to `retiredSecretPatterns`, never delete it.
- Never decrypt a file because a pattern went away. Only a removal that the person signs in Settings decrypts the files of a pattern. The Decrypt action of the Files page decrypts one `.eva-secret` file for an unlocked device, after the person confirms.
- Never take out a fixed secret pattern (`fixedSecretPatterns`).
- Keep each fixed pattern out of the signed record and out of `.eva/secret-files`. An older Eva would offer to remove it.
- Keep the sealed-path check of the Decrypt action. It stops a decoy copy of another secret that an agent made (#1109).
