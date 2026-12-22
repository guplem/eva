# New secret file (#1481)

A person makes an encrypted file from the Files page. No plain version ever reaches the disk.

## Steps

1. Core, `src/core/files/file-browser.ts`: `newSecretPlace` checks the folder and the name, and adds the `.eva-secret` end.
   It uses the checks of `newEntryPlace`, without the refusal of a secret name.
2. Core, `src/core/vault/vault-encryption.ts`: `createEncrypted` writes the empty file, encrypted, inside a sync step. Then it saves the vault.
3. API: `POST /api/vault/secrets/new-file` with `folder` and `name`. It answers the new path.
4. Web: **New secret file** between **New file** and **New folder**. The file opens in the editor after the unlock.
5. The guide, a browser test and a capture scene.

## Decisions

Each gap has a clear answer in the issue or in the code:

- **The route needs no unlock.** Encryption uses the public key, and Encrypt needs no unlock either.
- **The end is not added twice,** in any letter case, as Decrypt reads it.
- **The name without the end follows the rules of a plain name.** So `.eva-secret` alone, or a space before the end, is refused. Decrypt gives the file that name later.
- **`AGENTS.md`, `.gitignore` and `.gitattributes` are refused,** and so is the old `Scratch/` folder: Encrypt refuses them.
- **New file with a secret name** points to New secret file. New folder and Save of a chat page keep their message.
- **The dialog says that Eva adds the end,** so the new name is no surprise.
- **After a lock, a file with text opens as text, not in the editor.** Only the empty new file starts in the editor.

No gap is open.
