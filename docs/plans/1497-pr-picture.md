# One command puts the pictures of a change into the pull request

Issue: #1497.

## Goal

`bun run pr-picture <pull request> "<caption>" <picture> [--before=<picture>]` shows a picture in the description of an open pull request. It replaces the branch and the pull request that each change makes today.

## Design

- Start from the code of Terra Imperii (`scripts/pr-picture.ts`, `scripts/lib/pr-pictures.ts`).
- `scripts/pr-pictures.ts` holds the logic. It gets the GitHub API as a function, so a test gives a fake GitHub. `scripts/pr-picture.ts` reads the arguments and calls `gh api`.
- The command uses only the REST API: blobs, trees, commits and refs. No git push, so no hook runs.
- One lasting branch, `captures`, holds one folder for each pull request: the pictures and `pictures.json`, the list of the gallery.
- The description shows the gallery between two comment marks. The same caption replaces its picture.
- A branch update never forces. When the branch moved, the command starts again from the new tip.
- The repository comes from the git remote, through the `{owner}/{repo}` placeholders of `gh api`.
- `make-change` and `docs/vibe-coded-standard.md` name the rule.

## Decided from the repository

- **Files:** the scripts of Eva are flat in `scripts/`, with tests in `test/unit/`, as `demo-browser.ts` does.
- **Picture form:** Bun 1.4 has `Bun.Image`, which writes WebP. So a picture needs no ffmpeg.
- **Old `-captures` branches:** they stay, as the issue says.

## Gaps

1. **Video.** The command of Terra Imperii turns a short video into an animated WebP with ffmpeg. Does Eva need this now?
2. **Two runs at once for the same pull request.** Both runs write the description. How does the command keep both pictures there?
3. **The standard.** What does `docs/vibe-coded-standard.md` say, and must the setup report check it?
