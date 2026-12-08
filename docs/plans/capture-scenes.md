# Plan: capture-ui reuses the scenes of capture-design (#1335)

## Goal

An agent captures a screen that needs a tap, such as the chat image in full screen of #1323, with one `capture-ui.ts` command. It reuses the scene system of `capture-design.ts`. It does not write its own capture script.

## Steps

1. Move the `Scene` type and the step helpers of `capture-design.ts` into a shared module in `scripts/`.
2. Make `capture-design.ts` import them. Its captures keep their names and their pixels.
3. Make `capture-ui.ts` take scene names as well as addresses.
4. Add the scene of #1323: the chat image in full screen.
5. Update "Captures" in `src/frontends/web/AGENTS.md` and step 9 of `make-change`.

## Gaps

1. **The shape of the shared part.** Which file holds it, what moves into it, and where the scenes of a PR live.
2. **The command and the file names.** How `capture-ui.ts` tells a scene from an address, and how it names a scene capture.
3. **The before capture of a new scene.** A scene that only the PR adds does not exist on `origin/main`. How does an agent capture "before"?

## Decisions

1. **The shared part: extend `scripts/demo-browser.ts`.** Its header already says that it holds what the capture scripts share, and `AGENTS.md` says to extend a shared component before you add one. It gets:
   - the `View` type (`device`, `theme`) and a `Scene<Context>` type, whose `show` gets the context of its script: the design guide's `Demo`, or nothing;
   - the step helpers `openAddress`, `openChat`, `newChat`, `send`, `rename`, `deleteChat` and `hideHints`;
   - `pickScenes`, which picks scenes by name and fails on an unknown name.

   It imports no `src/` file, so one checkout's script can capture another checkout's server (gap 3). `Demo`, `setUp`, `sizes`, the WebP output and the design scenes stay in `capture-design.ts`. The scenes of a PR live in a list in `capture-ui.ts`, so they never run the design guide's set-up.

2. **The command and the file names.**
   - An argument that starts with `#` is an address. Any other argument is a scene name. The old usage still works.
   - A scene capture gets the name pattern of an address capture: `<prefix>-<scene>-<view>.png`, with the same three views.
   - An unknown scene name stops the script before the browser starts, with the list of known names. `capture-design.ts` drops an unknown name silently today, which breaks "never skip a capture silently". `pickScenes` makes both scripts fail the same way.
3. **The before capture: run the PR's script against a demo of `origin/main`.** The script talks to the server only over HTTP, and the server serves the client of its own checkout. So:
   1. Add a worktree of `origin/main` in `.claude/worktrees/`.
   2. Install its packages with `bun install --frozen-lockfile --ignore-scripts`. The `prepare` script would replace the git hooks that all worktrees share.
   3. Start its demo server on a free port, with `EVA_E2E_PORT`.
   4. Run the PR's `capture-ui.ts` with the same `EVA_E2E_PORT`.

   When the steps of a scene need the new screen, they fail on `origin/main`. Then the "before" capture is the nearest screen that exists, and the PR says so. `make-change` gets these steps.

## Test

A unit test covers `pickScenes` and the split of the arguments. A real run captures the scene of #1323 on the PR branch and on `origin/main`.
