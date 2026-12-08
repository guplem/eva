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

(Filled in step 3.)
