# Plan: file previews in the web chat (#1302)

## Goal

A file that the person sends, and a file that Eva sends, show in the web chat as a file. An image shows a small preview. A tap on the preview shows the whole image over the page.

## Design

1. Move `receivedFileNote` from `src/core/files/vault-files.ts` to a new `src/shared/received-files.ts`. The web client cannot import `src/core/`. Add `splitReceivedFiles(text)` there: it gives the text without the note lines, and the path of each note. The core keeps the same note text, so stored turns stay valid.
2. Add `receivedVaultPath(path)` to the same module: the vault path of a noted file, or null.
   - A relative path that starts with `.eva/scratch/` or `Scratch/` (an old vault) is a vault path.
   - A full path of a specialist chat holds `/.eva/scratch/received/` (or `\` on Windows). Keep the part from `.eva/`.
   - A clone path, such as `.mentions/<name>`, gives null.
3. Add `FileChips` (`client/FileChips.tsx`): one chip for each file.
   - An image (`mediaOf` kind `image`) with a vault path shows a small `<img loading="lazy">` from the download route. A tap opens `FullScreenFrame` with the whole image and a Download button.
   - If the image fails to load (an encrypted file, a file that the scratch clean removed), the chip falls back to the badge and the name.
   - Another file shows its badge (`fileBadgeOf`) and its name. With a vault path, the chip is a link to the Files page.
4. `UserMessage` shows the text without the notes, then `FileChips` with the person's files.
5. Eva's answer: image files show as image chips. Other files keep their `DownloadButton`.
6. Tests: unit tests for `splitReceivedFiles` and `receivedVaultPath`. Change the e2e tests of #409 to check for the chip, and add one for the tap that opens the image.
7. Docs: `docs/guide/reference.md` (what the chat shows).

## Gaps

- **G1. The image source.** A plain `<img src="/api/files/download?...">` or a `fetch` to a blob, as `MediaPreview` does. The route sends `application/octet-stream` with `nosniff`.
- **G2. The viewer.** `FullScreenFrame`, a `Dialog`, or the Files page.
- **G3. The service worker.** Does it cache or block `/api/files/download` for an `<img>`?
- **G4. The size of a preview.** Full image bytes for a thumbnail.

## Decisions

(Filled after the gap check.)
