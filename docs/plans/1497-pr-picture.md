# One command puts the pictures of a change into the pull request

Issue: #1497.

## Goal

`bun run pr-picture <pull request> "<caption>" <picture> [--before=<picture>]` shows a picture in the description of an open pull request. It replaces the branch and the pull request that each change makes today.

## Design

- Start from the code of Terra Imperii (`scripts/pr-picture.ts`, `scripts/lib/pr-pictures.ts`).
- `scripts/pr-pictures.ts` holds the logic. It runs git and `gh` through `ProcessRunner`, so a test uses a local remote and a fake `gh`. `scripts/pr-picture.ts` reads the arguments.
- The files go up with git, from a temporary repository. **Changed after a real run:** the first design used the REST API, as Terra Imperii does. The GitHub proxy of a cloud session refuses to write files through it. The temporary repository has no hooks, so no check runs for pictures.
- Each file has a short name, without the caption. **Found in a real run:** the same proxy breaks an image link with a long file name.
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

The sub-agents agreed on each one. No gap needs the person.

1. **Video.** The command of Terra Imperii turns a short video into an animated WebP with ffmpeg. Does Eva need this now? **No.** Eva shows screens, not motion, and a contributor can lack ffmpeg. The command refuses a video.
2. **Two runs at once for the same pull request.** Both runs write the description. How does the command keep both pictures there? **Each run reads the list on the branch again after it writes the description.** When the list changed, it writes again. So the last run to write leaves the newest gallery.
3. **The standard.** What does `docs/vibe-coded-standard.md` say, and must the setup report check it? **One line in "Pull requests and merge", with no name of a command.** The report does not check it: files and settings cannot show it. Other repositories copy the skill `make-change` exactly, so the skill names the command as Eva's own.
