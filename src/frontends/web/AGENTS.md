# Web front end

## Folders

`client/` holds one folder for each feature. Only `main.tsx` stays at its root. Tests mirror these folders in `test/unit/frontends/web/client/`. Names match the folders of `src/core/` where one exists.

- `ui/`: parts with no feature knowledge: icons, dialogs, menus, toasts, tooltips, back layers, gestures, keyboard, the look (cues, appearance).
- `text/`: show and edit formatted text, raw text, code and diffs, the links to vault files inside text, and the vault addresses (file paths and Life routes).
- `visor/`: EVE's face, its gaze, and the festive eyes of special days.
- `api/`: a base folder that every folder can import: the calls to the core, the event stream and the live state that they feed.
- `app/`: the shell: App, the main navigation, the last pages and the home page.
- `sessions/`: the chat view: conversation, answers, approvals, branches, chat list and details.
- `composer/`: the text box under a chat: mentions, attachments, the outbox, suggested replies.
- `new-chat/`: the draft and greeting of a new chat, and a share into Eva.
- `files/`: the Files page: tree, table, viewer, file actions and drafts. It also holds the image viewer, the download button and note conflicts.
- `projects/`: Project pages, the Projects home, the new Project form, repository setup.
- `things/`: the Things pages, forms and Eva's work.
- `life/`, `location/`: the Life pages and the location card.
- `pages/`: the frame, the actions and the pinning of a page.
- `widgets/`: the widget grid, its inputs, layout and the vault picker.
- `alerts/`: the notification center, push, problems, error fixes, error toasts and their reports.
- `updates/`, `voice/`, `vault/`, `engines/`, `guide/`: the section of Settings of that name, with its words and forms. They also hold the code that other folders share from them.
- `devices/`: the logins of a browser, other devices and remote access.
- `settings/`: Settings itself: routes, search, setup pages, and the sections that no other folder owns.

## Theme

- Follow the EVE design in `docs/design/eve/README.md`. It owns the colour tokens, the radii, the fonts and the icons.
- Take every colour from the EVE tokens at the top of `styles/ui-tokens.css`, such as `--panel`, `--ink`, `--accent` and `--ok`. Write no raw colour in a component rule.
- Take each space and text size from the `--space-*` and `--text-*` scale in `styles/ui-tokens.css`.
- Take each duration and curve from the `--dur-*` and `--ease-*` tokens in `styles/ui-tokens.css`.
- Animate only to give feedback, to show where a thing comes from, or to bridge a change.
- Never make a person wait for motion. A thing that comes in starts to show on the first frame, and no motion delays a tap. A switch of chat does not animate.
- Give the root of each new menu, dialog or toast `ref={exitFade}` from `client/ui/exit-fade.ts`, or `useExitFadeRef` when it also needs a ref object. Its still copy fades out in `--dur-exit` and takes no input (#1317).
- Use each state colour for the one meaning that the EVE guide gives it.
- Show a state with a shape or a word too, never with colour alone.
- Show one choice of a few with `Segmented`, or with `ChoiceChips` in a form. Keep chips for a choice where several options can be on.
- Reuse a shared component before you add one. Solve the same problem with the same pattern on every page. When a shared component does not fit, extend it. Do not add a second component for the same job.
- Use the shared classes before you add one: `card`, `pill`, `callout`, `field`, `field-hint`, `inline-form`, `button-row`, `guide-steps`, `command-line`. Buttons take `primary`, `ghost`, `danger` or `large`.
- A box that scrolls cuts the shadows of its cards at its padding. Give it room for `--shadow`: the Files page shows how. `test/e2e/shadows.spec.ts` finds a cut shadow, so add each new page with cards to it.
- Take each icon from `client/ui/icons.tsx`.
- Turn off a control with `aria-disabled`, not `disabled`, when a press must tell the person that the action cannot run. A press on it then plays the problem sound and vibration.
- Give each bottom sheet a back layer (`useBackLayer`), or set `data-sheet-drag="off"` on it. A drag down closes a sheet through Back (`client/ui/sheet-drag-watch.ts`).
- Show each wait with a shared component of `client/ui/Loading.tsx`, never with a sentence alone, such as "Loading…".
  - Inside a card, show `ProgressBar`. Give it the share of the work when Eva knows it, so it fills and shows the percentage. With no share, two lines of light move across it again and again. Give it a `detail` for a short fact beside the percentage, such as the time left.
  - For content that fills a large area, such as a chat or a list, show a skeleton with the shape of that content. Build it from `client/ui/skeleton-parts.tsx`. Put the skeleton of a page in the folder of its module.
  - A button label such as "Testing…" is not enough. While the button waits, put a `ButtonSpinner` before its label, give the button `aria-busy`, and show a `ProgressBar` below it. Give both the same share.

## Style sheets

- `styles/` holds every sheet. The order of the links in `index.html` is the cascade: a later rule wins on a tie. A new sheet needs a link, and a test fails without it.
- Name a sheet `<module>[-<subject>].css` with the folder names of `client/`. Start each sheet with a header that says what it holds. Update the header when the content changes.
- Put a new rule in the sheet of its module. A class that several modules use goes in a `ui-` sheet.
- Put a phone rule in the `-phone` sheet of its module, or in the `@media` block of its own sheet. Keep an at-rule whole in one sheet.
- To find a class, search for it in `styles/`.
- Do not move a rule across others that can match the same element. A rule that stayed out of place for that reason says so in its sheet header.
- Tests read the sheets through `test/support/web-sheets.ts`.

## Phone keyboard

- A focused text field does not mean that the keyboard is up. The keyboard's own button and Back close it, and the focus stays (#1272). To react to the keyboard, read `:root[data-keyboard="up"]` from `client/ui/keyboard-watch.ts`.
- An Android keyboard makes the page lower (`interactive-widget=resizes-content` in `index.html`). Do not add a fix that moves content above the keyboard by hand.

## Settings

- Add a setting to its section's file (`*Section.tsx`) as a `Card` with an `item` id. Add the same id to `searchEntries` in `client/settings/settings-routes.ts`, so the search finds it.
- Give a place a "?" help link only where the guide says more than the place. Add its topic to `client/guide/help-links.ts`. A card adds its `item` id to `cardHelp`. Another place uses `HelpLink`.
- Put the "?" of a page just after the page title, in a `title-row`, as a card does. Do not put it among the buttons of the page.
- Write a setup step's guide as numbered `guide-steps` in plain words, for a person who never used a terminal. Give each command a `CommandLine`, so the person copies it.

## Captures

- To capture the web app, start `bun run test/e2e/serve-demo.ts`. Then run `scripts/capture-ui.ts`: its header gives the arguments.
- To capture a screen behind a tap, such as a dialog, add a scene to `scenes` in `capture-ui.ts`, and give its name to the script. Do not write your own capture script.
- A scene adds a chat to the demo. Start a new demo for each run that captures a scene.
- To take the "before" capture of a PR, run the PR's `capture-ui.ts` against a demo of `origin/main`:
  1. Add a worktree: `git worktree add .claude/worktrees/capture-before origin/main`.
  2. In the worktree, run `bun install --frozen-lockfile --ignore-scripts`. The `prepare` script would replace the git hooks that all worktrees share.
  3. Set `EVA_E2E_PORT` and `EVA_E2E_GALLERY_PORT` to two free ports, such as 7511 and 7512. The demo also serves a gallery page, so the default gallery port clashes with a demo of the PR branch.
  4. In the worktree, start `bun run test/e2e/serve-demo.ts` with these two ports.
  5. In the PR checkout, run `capture-ui.ts` with the same `EVA_E2E_PORT`.
  6. Stop the demo, and remove the worktree.
- A scene that fails on `origin/main` stops the whole run. Capture the nearest screen in a second run, with an address such as `#/chats`.
- To show the captures in the PR, run `bun run pr-picture`: the header of `scripts/pr-picture.ts` gives the arguments. The files live in the branch `captures`. Never merge or delete it.
- When a change alters how a page of the EVE guide looks, update its captures in the same PR. `docs/design/eve/README.md` says when and how.
- In Git Bash, set `MSYS_NO_PATHCONV=1` for the capture command. Otherwise Git Bash turns `#/files` into a Windows path, and the captures show the wrong page.
