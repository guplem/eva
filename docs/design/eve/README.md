# EVE design system

The EVE style is the target design for Eva's web page. It takes its look from EVE, the robot in the film WALL·E: a pearl-white shell, a black visor and two glowing eyes.

This folder is the reference for the redesign. The redesign of #161 implemented it. Issues with the `UI` label continue it.

- [`reference.html`](reference.html) is the interactive reference. Open it in a browser. It shows every page on a computer (left) and on a phone (right), a colour picker, a light and dark switch, and all of EVE's expressions.
- [`screenshots/`](screenshots/) holds a capture of each page of the real web page, on a computer and on a phone, in light and dark. `scripts/capture-design.ts` takes them from the demo server, with example data. The section [Update the captures](#update-the-captures) gives the steps.

The reference is a mock-up. It uses example data, and its labels are English. It was made before a full review of Eva's features, so some parts differ from the code, on purpose or for now. The section [Differences](#differences-between-the-reference-and-the-code) lists them.

The rest of this guide describes the web page as the code builds it. Where this guide and the reference differ, follow this guide. Where the code and the reference differ, [Differences](#differences-between-the-reference-and-the-code) says why.

## How to use this reference

- Copy the reference as closely as possible. To close an open gap, change the code to match the reference, not the reference to match the code. Keep each difference in "Differences on purpose" while its reason holds.
- When the reference shows a feature that Eva does not have, build it if it is small and clearly useful. Otherwise, adapt the design to what exists, and write down the gap in the issue.
- When Eva has a feature that the reference does not show, design it with the same parts: the same tokens, components and expressions.
- Keep the existing rules of the web client: `role` and `aria-label` names that the end-to-end tests use, 36 px touch targets on a phone, and the theme setting.

## Principles

1. **Soft objects, no lines.** Surfaces separate by fill and shadow, not by borders. A border shows only where state needs it, such as the amber border of a permission card.
2. **Pills for actions.** Buttons, chips and status labels are fully round. Cards have large radii.
3. **One colour.** The person picks one seed colour. Every other colour comes from it.
4. **EVE is a character.** Her eyes show what Eva is doing. One state always uses the same expression.
5. **The phone is first class.** Each page has a phone layout, with the main action within reach of the thumb.
6. **Every state has a shape.** Status uses a colour and a form together: a pill, a dot, an icon. Colour is never the only signal.

## Colour

### The seed

The person picks a seed colour. The default seed is EVE blue, `#2aa8ff`. The code converts the seed from sRGB to OKLCH, and keeps three numbers:

| Variable | Meaning            | Rule                                                                             |
| -------- | ------------------ | -------------------------------------------------------------------------------- |
| `--h`    | Hue                | The seed hue.                                                                    |
| `--c`    | Chroma             | The seed chroma, at most 0.2.                                                    |
| `--l`    | Lightness          | The seed lightness, from 0.45 to 0.9.                                            |
| `--on-l` | Text on the accent | 0.2 (dark text) when the seed lightness is above 0.72. Otherwise 1 (white text). |

`client/ui/appearance.ts` does the conversion (`hexToOklch`) and the limits (`seedVariables`). It also gives the phone's `theme-color` from the seed. `reference.html` has its own copy of `hexToOklch`.

### Tokens

Every token is an `oklch()` value that uses the seed. Neutrals get a small tint of the seed hue.

| Token                  | Light                                       | Dark                      | Use                                                   |
| ---------------------- | ------------------------------------------- | ------------------------- | ----------------------------------------------------- |
| `--bg`                 | `oklch(0.972 0.008 h)`                      | `oklch(0.16 0.02 h)`      | Page background                                       |
| `--bg2`                | `oklch(0.925 0.018 h)`                      | `oklch(0.23 0.045 h)`     | End of the main gradient                              |
| `--side`               | `oklch(0.986 0.005 h)`                      | `oklch(0.18 0.02 h)`      | Nav rail, lists, inspector                            |
| `--panel`              | `oklch(1 0 0)`                              | `oklch(0.22 0.022 h)`     | Cards, bubbles, composer, dialogs                     |
| `--ink`                | `oklch(0.25 0.025 h)`                       | `oklch(0.94 0.012 h)`     | Text                                                  |
| `--muted`              | `oklch(0.55 0.025 h)`                       | `oklch(0.7 0.03 h)`       | Secondary text                                        |
| `--line`               | `oklch(0.915 0.012 h)`                      | `oklch(0.29 0.025 h)`     | Rare dividers                                         |
| `--chip`               | `oklch(0.95 0.012 h)`                       | `oklch(0.26 0.025 h)`     | Chips, inputs, step lines                             |
| `--accent`             | `oklch(l c h)`                              | `oklch(max(l, 0.74) c h)` | Main buttons, active states                           |
| `--accent-ink`         | `oklch(min(l, 0.52) 0.9c h)`                | `oklch(max(l, 0.82) c h)` | Accent text and icons on neutral surfaces             |
| `--on-accent`          | `oklch(on-l 0.03 h)`                        | `oklch(0.17 0.03 h)`      | Text on the accent                                    |
| `--soft`               | `oklch(0.945 0.25c h)`                      | `oklch(0.3 0.45c h)`      | User bubbles, selected items                          |
| `--soft-ink`           | `oklch(0.4 0.6c h)`                         | `oklch(0.92 0.4c h)`      | Text on `--soft`                                      |
| `--eye`                | `oklch(0.87 min(c, 0.13) h)`                | same                      | EVE's eyes                                            |
| `--glow`               | `oklch(0.74 c h)`                           | same                      | Glow of the eyes, the send button and the main button |
| `--visor` / `--visor2` | `oklch(0.26 0.02 h)` / `oklch(0.07 0.01 h)` | same                      | Visor gradient                                        |
| `--shell`              | `oklch(1 0 0)`                              | `oklch(0.32 0.02 h)`      | White ring around a large visor                       |

Semantic colours do not follow the seed:

| Token                  | Light                                           | Dark                                          |
| ---------------------- | ----------------------------------------------- | --------------------------------------------- |
| `--ok` / `--ok-bg`     | `oklch(0.56 0.14 150)` / `oklch(0.95 0.04 150)` | `oklch(0.8 0.15 150)` / `oklch(0.3 0.06 150)` |
| `--warn` / `--warn-bg` | `oklch(0.6 0.14 65)` / `oklch(0.96 0.05 85)`    | `oklch(0.84 0.13 80)` / `oklch(0.32 0.06 75)` |
| `--warn-ink`           | `oklch(0.45 0.12 65)`                           | same as `--warn`                              |
| `--on-warn`            | `oklch(0.2 0.03 70)`                            | same                                          |
| `--bad` / `--bad-bg`   | `oklch(0.56 0.19 25)` / `oklch(0.95 0.03 25)`   | `oklch(0.74 0.16 25)` / `oklch(0.32 0.07 25)` |

- `--ok` shows a thing that is done or passed.
- `--warn` shows a thing that waits for the person or the network: a step that is left, an approval, a warning, offline.
- `--chip` shows a thing that is optional.
- `--bad` shows a failure, or a button that deletes or refuses.
- `--warn-ink` is small text on `--warn-bg`. `--on-warn` is text on a solid `--warn`.

The file kinds of the Files page have their own fixed colours, `--type-red` to `--type-pink`. They do not follow the seed either. The Projects home page gives each project one of them, by a hash of its folder name.

The colours of code have their own fixed tokens too. They show a kind of text and carry no state. Each one has a contrast of at least 4.5:1 on `--panel`, on `--chip` and on `--soft`, also under the fill of a code block:

| Token              | Light                  | Dark                    | Code                                                   |
| ------------------ | ---------------------- | ----------------------- | ------------------------------------------------------ |
| `--syntax-comment` | `oklch(0.5 0.02 250)`  | `oklch(0.73 0.025 250)` | Comments, in italic, and the marks of code in Markdown |
| `--syntax-string`  | `oklch(0.48 0.13 150)` | `oklch(0.8 0.14 150)`   | Strings                                                |
| `--syntax-number`  | `oklch(0.5 0.14 50)`   | `oklch(0.8 0.13 60)`    | Numbers                                                |
| `--syntax-keyword` | `oklch(0.48 0.2 305)`  | `oklch(0.79 0.14 305)`  | Keywords, in weight 600                                |
| `--syntax-key`     | `oklch(0.46 0.14 255)` | `oklch(0.8 0.1 235)`    | Keys and attributes, in weight 600                     |
| `--syntax-tag`     | `oklch(0.49 0.18 15)`  | `oklch(0.78 0.13 15)`   | Tags, in weight 600                                    |

`src/frontends/web/styles/ui-tokens.css` gives a name to each shared value of this guide. Use the name, not the value:

- Shadows: `--shadow`, `--shadow-small`, `--menu-shadow`, `--dialog-shadow`, `--sheet-shadow` and `--send-shadow`. Use `--shadow-small` for a card in a box that scrolls and has little padding.
- Glows: `--button-glow` and `--send-icon-glow`.
- Fills: `--main-gradient`, `--send-fill` and `--scrim`.
- Radii: `--radius-*`. Fonts: `--font` and `--mono`.
- Space and text steps: `--space-*` and `--text-*`.

### The palette picker

The Appearance setting offers 15 seeds, and a free colour input:

| Name               | Seed      | Name  | Seed      | Name     | Seed      |
| ------------------ | --------- | ----- | --------- | -------- | --------- |
| EVE blue (default) | `#2aa8ff` | Lime  | `#a3d82b` | Pink     | `#ff5ca8` |
| Cyan               | `#11c5d9` | Sun   | `#f7c600` | Magenta  | `#d63bd9` |
| Teal               | `#14b8a6` | Amber | `#ff9f1a` | Violet   | `#8b5cf6` |
| Mint               | `#34d399` | Coral | `#ff6f59` | Indigo   | `#5468ff` |
| Leaf               | `#4caf50` | Red   | `#e5484d` | Graphite | `#6b7a90` |

The seed is an appearance setting, as the theme is. Store it per browser with them (`client/ui/appearance.ts`).

## Typography

- **Interface:** Quicksand, a variable font. The interface uses mostly weights 500, 600 and 700. Fallback: `"Nunito", system-ui, sans-serif`. Body text uses weight 500, at 13 px.
- **Code, paths, commands and codes:** IBM Plex Mono, weights 400, 500 and 600, and the italics of 500 and 600. Fallback: `ui-monospace, monospace`. The bold and the italic of code have their own faces: a face that the browser makes up can be wider, and the pretty raw editor needs each glyph to keep its width (#1393). The coloured layer of that editor turns off the faces that the browser makes up (`font-synthesis: none`).
- **Scale (px):** 11, 12, 13 (body), 14, 15, 17 to 18, 20 (page titles, 18 on a phone), 24 to 32 (greetings and large titles), 32 to 40 (pairing code). Uppercase labels use 11 to 13 px, with a letter spacing from 0.04em to 0.09em.
- Bundle the fonts with the web client. The executable must work with no internet access.

## Shape and space

| Element                                     | Radius                               |
| ------------------------------------------- | ------------------------------------ |
| Buttons, chips, status pills, search fields | 999 px (pill)                        |
| Cards                                       | 22 px                                |
| Eva's bubble                                | 24 px, with 8 px at the bottom left  |
| User's bubble                               | 24 px, with 8 px at the bottom right |
| Composer                                    | 28 px (24 px on a phone)             |
| Dialogs                                     | 28 px                                |
| Bottom sheets                               | 30 px at the top                     |
| Nav rail buttons                            | 18 px                                |
| Step lines, code blocks, inputs             | 14 px                                |
| Code in a line of text                      | 4 px                                 |

Spacing uses steps of 4 px. Common gaps are 8, 10, 12, 14 and 18 px. Eva has one density: the small one. Page padding is 28 px on a computer and 14 px on a phone.

## Shadows, glow and gradients

- **Card shadow (light):** `0 10px 30px oklch(0.4 0.05 h / 0.11), 0 1px 2px oklch(0.4 0.05 h / 0.06)`.
- **Card shadow (dark):** a 1 px ring in `--line`, plus `0 12px 30px oklch(0 0 0 / 0.4)`. Dark surfaces need the ring, because a shadow does not show on a dark ground.
- **Menu shadow:** a menu floats over cards of the same fill, so `--menu-shadow` draws its edge. In the light theme, it is a faint ring at 8 % and a closer, darker shadow than the card shadow. In the dark theme, the ring is a step lighter than `--line`.
- **Main area background:** `radial-gradient(ellipse 90% 70% at 50% 0%, var(--bg), var(--bg2) 120%)`. The top is light, and the bottom is a little darker and more tinted.
- **Main button:** `--accent` fill. Some main buttons also glow, with `0 6px 18px -6px var(--glow)` (`--button-glow`). They are on the login page, the new-device notice, the sheets of short forms, and the update dialog.
- **Send button:** EVE's pearl shell, 40 px (the touch target on a phone: 36 px). It uses `--send-fill`, a soft radial gradient, and `--send-shadow`, a thin inner edge and a small drop shadow. The arrow points up, in `--accent-ink`, with a 2.3 px line. In the dark theme, the pearl is dark and the arrow glows a little (`--send-icon-glow`). The button is not a visor: a black disc reads as a hole in the box. The button changes with the state:
  - When the box is empty, the button is a flat `--chip` disc with a `--muted` arrow.
  - When the browser can record and the box is empty, a microphone button on the same pearl takes its place. If voice notes are not set up, it opens their setup.
  - While a turn runs and the box is empty, the pearl shows a Stop square in `--ink`, at the same place. The microphone sits beside it with no fill, in `--muted`.
- **Visor:** `radial-gradient(ellipse at 50% 22%, var(--visor), var(--visor2) 72%)`.
- **Eyes:** `filter: drop-shadow(0 0 0.05em var(--eye)) drop-shadow(0 0 0.14em var(--glow))` on the wrapper of the two eyes, so that every eye shape glows the same way.
- **Scrim behind a dialog:** `oklch(0.25 0.03 h / 0.32)`. Dark: `oklch(0.05 0.01 h / 0.55)`. On a phone, the scrim of a bottom sheet adds a 3 px backdrop blur. On a computer, the new-device and update dialogs and the sheets of short forms add it too.

## Motion

Motion gives feedback, shows where a thing comes from, or bridges a change that would jump. It never makes the person wait: Eva must feel fast. A thing that comes in starts to show on the first frame and settles fast. A menu grows a little from its button. A menu, a dialog, a sheet or a toast that closes leaves a still copy that fades out and takes no input, so the next tap goes through (#1317). A sheet also slides down a little. A new page or settings section fades in from part of its opacity. The knob of a switch slides, and a button lights up a little under the pointer. With reduced motion, none of these play. A switch of chat does not animate. The send of a message is the one long motion: the message box turns into the new bubble (#943), while the chat glides until that bubble is at the top of the view (#1585). An answer bubble that changes its size on the page grows or shrinks to it, and its new parts fade in (#1331). An answer that comes with a chat that opens shows at once. Motion moves `transform` and `opacity`, and a colour may fade. A rule that must move more says why in a comment that starts with `Motion exception:`. Examples are the progress fill, the skeleton shimmer, the card flash and the visor.

| Token          | Value                            | Use                                                                        |
| -------------- | -------------------------------- | -------------------------------------------------------------------------- |
| `--dur-press`  | 100 ms                           | The press of a button or a tappable row                                    |
| `--dur-exit`   | 120 ms                           | The fade of a menu, dialog or toast that closes                            |
| `--dur-fast`   | 150 ms                           | Hover colours, menus, tooltips, chevrons, a new page                       |
| `--dur-medium` | 220 ms                           | Dialogs, sheets, toasts, the chat details, the pill of a segmented control |
| `--dur-slow`   | 400 ms                           | A fill or a ring that shows progress                                       |
| `--dur-morph`  | 560 ms                           | The send morph from the box to the bubble                                  |
| `--ease-out`   | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Things that come in, and most changes                                      |
| `--ease-in`    | `cubic-bezier(0.4, 0, 1, 1)`     | Things that leave                                                          |

The visor and the looping waits keep their own timing, which [EVE's expressions](#eves-expressions) and [Components](#components) give.

## Layout

### Computer

A grid of four columns: nav rail (76 px), list (300 px), main area (flexible) and inspector (300 px). A page without a list or an inspector drops that column.

- **Nav rail:** EVE's visor at the top, then the entries that the person chose in Settings > Personalize > Navigation (`client/app/nav-choice.ts`). By default, all of them show: Chats, Files, Projects, Cases, Eva's work, People, Inventory, Pets and Periods. The person can change their order. A computer always shows Settings. It stays at the bottom, outside the part that scrolls. A low window still shows it. A count badge in `--warn` shows on Chats when an approval waits, and on Settings when setup steps are left. With no approval, a count badge in `--accent` shows the unread chats on Chats, and the unread Project chats on Projects. The visor's face shows the one main state, in this order: offline, an approval, a problem, a chat that waits for setup, or chats at work (`client/visor/nav-visor.ts`). A tap on the visor opens the home page and plays a short playful face. A count in `--warn` on the visor shows the problems that need the person: a snoozed or dismissed problem does not count, and changes no face. The count is `--bad` when one of them is an error. Then the crossed face glows red and pulses, except while the center is open. With no count, a small accent dot shows an unread update, a setup step that is left, an unread chat whose entry is hidden, or that Eva does not answer. Offline, a crossed wifi in the warn hue takes the place of the eyes, and a tap plays no playful face.
- **List:** a title with a "New" button, a search field, and items grouped by day ("Today", "This week").
- **Main area:** a header (title, subtitle, status pill, actions), the content in a column that fills the free width, and the composer. In a chat, an answer takes at most 86 % of the column, and a message of the person at most 72 %.
- **Inspector:** the details of the selected item, such as the chat details.
- **Pinned page:** a chat with a pinned page (#1130) adds a column between the main area and the inspector: 400 px at first, 320 px at least, on `--side`, with a divider on its left edge. Its header has the pin icon in `--accent-ink`, the page name and an unpin button. The page fills the rest, as a card with the card shadow. The chat keeps at least 480 px. Below that, the page becomes the bar of the phone. The inspector stays beside the column only while the chat keeps 640 px. Otherwise it opens over the column, with the dialog shadow, and only when the person asks.

### Phone

From top to bottom: the header (back or menu button, title and subtitle, more button), the content, the composer, and a bottom tab bar with the entries that the person chose, and Eva. By default, the entries are Chats, Files, Projects and Cases. The person picks up to four and their order, and Settings can be one of them. The bar spreads one to five tabs over its width. The Eva tab is the nav visor, with the label "Eva". It always shows, and it opens the home page, which has a bell and a button to Settings. List pages use a large 30 px title.

Dialogs are centred boxes on a computer and bottom sheets on a phone. Their buttons stack at full width in a sheet. `phoneDialogForm` in `client/ui/Dialog.tsx` picks the phone form of every dialog. A sheet follows a drag down. A long drag or a fast flick closes it as the Back button does, and a short drag springs it back (`client/ui/sheet-drag.ts`). Every sheet already opens at the height of its content, so a drag up only stretches it a little.

## Components

All of them are in `reference.html`. The class names there are short; pick clear names in the code.

| Component         | Reference class                                      | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Visor             | `.mk`                                                | Sizes: 28 px in messages, 36 px in the nav rail, 76 px and 128 px (with the white shell ring) for empty and login states.                                                                                                                                                                                                                                                                                                                                                                                                 |
| Button            | `.btn`, `.pri`, `.soft`, `.out`, `.ghost`, `.danger` | Pill. One main (`.pri`) button per view.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Chip              | `.chip`                                              | For a filter where any number of choices can be on, such as the Status of the projects. A chosen chip has the `--soft` fill, an `--accent` line and a tick, because a solid accent fill is the look of a main button.                                                                                                                                                                                                                                                                                                     |
| Segmented control | (none)                                               | One choice of a few, such as the theme, the model or the Open, Closed and All filter. One `--chip` track holds the options. One `--accent` pill slides to the choice, so the options read as one control with one choice. Options that do not fit wrap to a second row, and the pill follows. The code calls it `Segmented` (`.segmented`).                                                                                                                                                                               |
| Search field      | (none)                                               | A magnifier and a text box in a pill. On the page it is a card: `--panel` and the card shadow. In a side list it takes `--chip`. The code calls it `SearchField`.                                                                                                                                                                                                                                                                                                                                                         |
| Check box         | (none)                                               | An 18 px box with 6 px corners and a `--muted` line. A checked box has the `--accent` fill, and its tick grows in. A radio button is a circle of the same size. A chosen one has a thick `--accent` ring.                                                                                                                                                                                                                                                                                                                 |
| Field and button  | (none)                                               | A button beside a field is as tall as the field (`--field-height`).                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Tabs              | (none)                                               | One look for every row of tabs. A `--line` rule runs under the row, and an `--accent` line marks the shown tab, with `--accent-ink` text. The others are `--muted`. The panel below is the content of the tab. The code calls it `Tabs`.                                                                                                                                                                                                                                                                                  |
| Status pill       | `.st.ok`, `.warn`, `.bad`, `.idle`, `.live`          | A dot and a word. `.live` has a glowing dot.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Card              | `.card`                                              | `--panel` fill and the card shadow.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Chat list item    | `.ci`                                                | Title, last line of the chat, time, and a status pill: "Needs you", "Working" or "Unread". "Working" is a `--chip` pill with `--muted` text and a `--muted` dot that breathes. With an unread answer too, it gets an `--accent` ring and an `--accent` dot. Blue shows only when an answer waits. An unread chat shows its last line in `--ink`. On a phone, a dot on the list button shows an unread chat.                                                                                                               |
| Message bubbles   | `.msg`, `.bub`                                       | Eva's bubble is a card with the visor at its lower left, next to its tail. The person's bubble is `--soft`.                                                                                                                                                                                                                                                                                                                                                                                                               |
| Message files     | (none)                                               | The files of a message, under its text. An image is a small picture with a `--line` border and the `--radius-input` corners. A tap shows it whole in the full-screen layer of a page. Another file is a chip with its type badge and its name. The code calls them `.file-chips`.                                                                                                                                                                                                                                         |
| Folded steps      | `.steps`                                             | One line: an icon, a pill with the count of steps (2 or more), the last step, a pill with the count of messages, and an arrow that opens the list. The time shows only in the working indicator.                                                                                                                                                                                                                                                                                                                          |
| Step list         | `.stl`                                               | One line per step: an icon, an action pill and the detail. A step opens a dialog with its input and output. A message shows whole, on a panel, under EVE's face. A link at the bottom hides every step but the messages.                                                                                                                                                                                                                                                                                                  |
| Working indicator | `.working`, `.dots`                                  | Three glowing dots and the time.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Progress bar      | (none)                                               | A wait inside a card. A `--chip` pill track and an `--accent` fill with a `--glow` shadow. A known share fills the bar and shows the percentage. An unknown share runs two lines of light across it. The code calls it `.progress`.                                                                                                                                                                                                                                                                                       |
| Skeleton          | (none)                                               | A wait for content that fills a large area. `--line` shapes with a `--chip` shimmer, and the radii of the content to come: list items, bubbles, cards and facts. The code calls it `.skeleton`.                                                                                                                                                                                                                                                                                                                           |
| Composer          | `.cmp`, `.box`                                       | Attach, engine and model chip, microphone, send or stop. The engine chip picks the engine, the model and the effort. The engine shows only when Eva finds more than one. Once a chat has a turn, only the effort changes. A short screen folds it to one row: +, the text, and send. The + menu holds attach, the text actions, the saved prompts and the engine chip's choices.                                                                                                                                          |
| Context ring      | `.ring`                                              | A conic gradient that shows the share of context in use.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Permission card   | in the approval page                                 | Amber border, a "Needs you" pill, the chat that asks, a title, the exact command, and two buttons: Allow once and Deny. A request that names an action category adds a ghost button, Do not ask again, between them. It opens a dialog that asks the person to confirm. A card with the model's questions shows each question with its options and an own-answer field, and two buttons: Send answers and Skip.                                                                                                           |
| Dialog and sheet  | `.scrim`, `.dlg`, `.sheet`                           |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Toast             | `.toast`                                             | Inverted (`--ink` fill, `--bg` text), at the bottom, with text and up to two small buttons. A ring around the close button empties, then the toast closes. The code calls the part `Toast`.                                                                                                                                                                                                                                                                                                                               |
| Tooltip           | (none)                                               | A short hint over an element. Inverted, as the toast is. It shows above the element, or below when the top has no room. An element can ask for the right side with `data-tooltip-side="right"`, as the nav rail does. On a phone, a long press shows it, unless the element has a context menu. A hint of several lines shows its first line in bold, as a title. `data-tooltip-target` on a part of the element points the hint at that part. The code calls it `.tooltip`; an element asks for one with `data-tooltip`. |
| Banner            | `.banner`                                            | `--warn-bg`, for page-wide states.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Setup step        | `.check`                                             | A round mark, a title, a detail and a button.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Day timeline      | `.tl`                                                | The work of today on a 24-hour bar, with a glowing "now" line.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Toggle            | `.tog`                                               | A `<button role="switch">` with `aria-checked`. The knob moves, so the state does not show by colour alone. The code calls it `.toggle`.                                                                                                                                                                                                                                                                                                                                                                                  |
| Diff              | `.diff`                                              | Added lines on `--ok-bg`, removed lines on `--bad-bg`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

Icons are simple line icons on a 24 px grid, 1.8 px stroke, round caps (`client/ui/icons.tsx`). Eva draws her own icons: they come from no icon library. The design reference page of the web app (Settings, Development) shows each icon with its use. Give each icon one meaning on every page.

The visor has five sizes. A large visor stands alone on a page, so a white shell ring separates it from the background. A small visor sits next to text, so it has no ring.

| Size   | Class  | Shell ring | Use                                 |
| ------ | ------ | ---------- | ----------------------------------- |
| 28 px  | `s`    | No         | Next to a message or a dialog title |
| 36 px  | (none) | No         | Nav rail, a card or a notice        |
| 56 px  | `m`    | Yes        | The greeting of the day panel       |
| 76 px  | `l`    | Yes        | An empty page or a page-wide notice |
| 128 px | `xl`   | Yes        | Login and the new chat greeting     |

The favicon and the app icons in `src/frontends/web/icons/` draw the visor in EVE blue. [`eva.svg`](eva.svg) is the animated face of the README.

## EVE's expressions

Only the eyes change. The visor stays round and still. Most faces blink. Happy, wink, delighted, asleep and error have their own motion, or none, instead. The skeptical face blinks with one eye only. A transition of 0.35 s morphs one face into the next.

![All expressions](screenshots/expressions-light.webp)

| Class        | Name      | Eyes                                                  | Motion                                                            | Use                                                                                    |
| ------------ | --------- | ----------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| (none)       | Neutral   | Ovals, tilted 14°                                     | Blink every 7 s                                                   | At rest. The icon and each answer.                                                     |
| `e-joy`      | Happy     | Filled crescents (an oval with the lower part masked) | Small bounce                                                      | A new chat, a greeting, a finished task, a complete setup.                             |
| `e-wink`     | Wink      | Two ovals                                             | One eye closes every 2.6 s and holds; the other squeezes a little | Done and saved.                                                                        |
| `e-love`     | Delighted | Hearts                                                | Heartbeat                                                         | Thanks, a device allowed.                                                              |
| `e-surprise` | Surprised | Large circles                                         | A pop every 3 s                                                   | A new version, a new message.                                                          |
| `e-think`    | Thinking  | Small, looking up                                     | Drift between the upper corners                                   | The engine thinks, with no text yet.                                                   |
| `e-scan`     | Searching | Ovals                                                 | Look left, right, up and down, with pauses                        | Pairing a device, a search in the vault.                                               |
| `e-listen`   | Listening | Circles                                               | Grow and shrink                                                   | Waiting for a message or an answer.                                                    |
| `e-focus`    | Focused   | Thin lines                                            | None                                                              | Project mode, tests.                                                                   |
| `e-firm`     | Firm      | Flat top, tilted inward                               | None                                                              | Asks permission for something important.                                               |
| `e-skeptic`  | Skeptical | One line, one raised oval                             | None                                                              | A note conflict.                                                                       |
| `e-worry`    | Worried   | Inner ends raised                                     | Small tremble                                                     | No connection to the hub (the one computer that runs the Telegram bot and Eva's work). |
| `e-sad`      | Sad       | Flat top, outer ends down                             | None                                                              | A run of Eva's work failed, a denied permission.                                       |
| `e-error`    | Error     | Two crosses                                           | None                                                              | Something broke and needs the person.                                                  |
| `e-sleep`    | Asleep    | Thin lines and a floating "z"                         | The lines breathe                                                 | The hub rests, no work waits. A chat waits for setup.                                  |

`stateFaces` in `client/visor/visor-faces.ts` maps each state to its face, as the "Use" column says. Pages pick a state face there. Only the playful faces, such as a tap on the nav visor and the festive eyes, name a face by hand. Some uses have no page yet, such as the wink for a saved note and the sad face for a failed run of Eva's work.

The login page rotates faces while it waits: searching (5 s), thinking (3 s), happy, wink, surprised, listening and delighted.

With `prefers-reduced-motion`, no face moves and no eye blinks. The waits stand still too: a skeleton loses its shimmer, and a running bar shows a still part of its fill.

### Festive eyes

Some days are special, such as a holiday or a solstice. On such a day, the welcome places show that day's eyes: the new chat greeting, the login code page, the nav visor at rest and the tab icon. `client/visor/special-days.ts` picks the day, and `client/visor/festive-art.ts` draws its eyes.

A festive visor has the class `festive`, a motion class `f-*`, and its own hue. On some days, the 76 px and 128 px visors also show a decoration, such as a hat, or a small scene. State faces never change, because they inform. The days are a surprise, so no page lists them. The reference page has no festive eyes.

## Pages

Each page has a computer and a phone capture, in light and dark. The light captures are below. They show the code, not the reference.

### Log in: confirm this device

![Computer](screenshots/login-computer-light.webp) ![Phone](screenshots/login-phone-light.webp)

- The code is large, easy to read from a distance, and copies with one tap.
- Each way to allow the code has a line with an icon: on Eva's computer, in a terminal, in Telegram, or on an Eva page on another device.
- While the page waits, EVE changes face, so the page looks alive.
- The token stays as a fallback, behind a quiet link.

### Home

![Computer](screenshots/home-computer-light.webp) ![Phone](screenshots/home-phone-light.webp)

- This is the home page, at `#/home`: a tap on the visor opens it from any page. It is a page of its own, with no chat list, apart from the New chat page.
- The header has no title on screen. On a phone, a ☰ button at the top left opens a menu with every page, also the pages that the tab bar hides. The tabs come first, in the person's order. A computer's rail shows every page, so its home page has no menu.
- A bell at the top right opens the notification center. It shows the same count and dot as the visor. On a phone, a gear beside it opens Settings.
- With a widget on, a tiles button before the bell opens the widget layout in Settings.
- EVE greets with happy eyes instead of a blank page.
- When a problem needs the person, or Eva does not answer, the line under the greeting is a button in `--accent-ink`, with an underline and a chevron. It opens the notification center (#1315).
- With a widget on, the page is the day panel. The 56 px visor, the greeting and its line take one row at the top left. On a computer, the header slot at the right of that row holds one widget: 72 px high, from 320 to 640 px wide. When the row has no room for both, the slot takes its own row under the greeting, at the full width. On a phone, the widget of the slot is the first row of the grid. The widgets fill the rest of the page above the message box, in sandboxed frames, at the places of the widget layout. A corner button opens one in full screen. The panel shows no suggestions. [docs/widgets.md](../../widgets.md#sizes) gives the place of each size on a computer and on a phone.
- A **Things** card shows the session (#1413): the active Thing with its facts in `--muted`, and a pill with the time left. With no session and no active Thing, it shows the pill "No session" and **Start doing Things**. In the day panel it takes its own row under the greeting, up to 640 px wide, so the header slot keeps its place. With no widget on, it sits under the greeting. A tap opens the session as a dialog. With no vault, it does not show.
- The page shows no location. The location is a state of Eva, so the Status card of the Settings home page shows it (#1251).
- With no widget on, the large visor greets in the centre. The chat suggestions show under it, as on the New chat page.
- With no engine or no vault, EVE sleeps instead. She names the missing step, with a button to it, and the message box locks. With a widget on, the step takes the row of the greeting, and the widgets stay below it. The header slot then takes its own row under the step.
- The engine and the model show in the composer, and change there.
- A message from this box makes a new chat and opens it in Chats.

### New chat

![Computer](screenshots/new-computer-light.webp) ![Phone](screenshots/new-phone-light.webp)

- Chats > New chat opens a page at `#/chats/new`: the title "New chat", the engine and the mode under it, the chat suggestions and the message box. It has no greeting and no widgets.
- The chat suggestions are one column of up to 5 rows, in the centre of the page. The column is 480 px wide at most. A ghost "Edit the suggestions" button shows under it. Each row is a card with a chat icon and one line of text, at least one touch target high. A tap puts its text in the message box and sends nothing. With no suggestions, the button says "Add suggestions" and shows a plus. The person edits the list in Settings > Personalize > Chat suggestions. An empty chat with Eva shows the same suggestions under its greeting.
- With no engine or no vault, the page names the missing step, as the home page does.
- The page shares its unsent text with the home page, so a text never gets lost between them.

### A conversation at work

![Computer](screenshots/chat-computer-light.webp) ![Phone](screenshots/chat-phone-light.webp)

- The agent steps fold into one line that shows the last step, also while Eva works. The bubble shows her newest message, and the working indicator below it. A tap opens the list.
- While Eva works, the send button becomes Stop, at the same place.
- The context is a ring.
- Retry, Fork, Copy and the speaker of Read aloud show under each answer, with no menu. On a phone, the tasks button shows only its number, so the actions keep one row.
- While Eva reads an answer aloud (#1252), a bar sits at the bottom of its bubble, under a `--line` border: play or pause, the time, the shared range slider, the speed and close. The word that she says has `--soft` behind it, in `--soft-ink`.
- The background tasks of an answer show at the right end of that row. They are information, not an action. A check shows when they all ended.
- A page of an answer (#1129) shows under its text, at the full width of the bubble and 320 px high, with a `--line` border, the 14 px radius and `--bg` behind it. The corner button opens full screen, as for a widget. A page that Eva cannot show is a `--chip` note with an info icon.
- A row under the page holds Save and Pin as small ghost pills, outside the frame, so they never cover the page (#1130). Save reads "Save to files", and opens the chooser of the folder (#1379): a dialog with one row for each folder. The chosen row is `--soft` with a check. "Save here" is the primary button, and "Another folder" is a ghost button that opens the vault picker. The toast after a save has "Show in Files" and "Tell Eva". A saved page shows a check and "Saved to files" in `--ok`, and its menu shows it in Files (#1235). A page in the notes shows "In your notes" in `--ok`, as a link to the note in Files. A pinned page shows "Pinned" on `--soft`. On a phone, a pinned page is a `--soft` pill bar above the message box, with its name, a full-screen icon and an unpin button.
- When the answer ends with a question, a row of chips above the empty composer shows Eva's suggested replies. Each chip is a `--panel` pill with a `--line` border and `--accent-ink` text. The row scrolls sideways when the chips do not fit, and a long reply wraps inside its chip. A chip puts its reply in the box, so the person can edit it before the send. On a computer, the first chip holds the Tab key on `--soft`, because Tab takes it. The box keeps its placeholder.
- The composer and its chips sit on a band of `--bg2` at 80% opacity, so the chat shows faintly behind it. The band reaches both sides of the chat, so it never cuts the shadow of a card. The chat fades into the band over `--space-6` just above the composer.

### Eva asks for permission

![Computer](screenshots/approval-computer-light.webp) ![Phone](screenshots/approval-phone-light.webp)

- The permission card is in the chat that asks, with an amber border.
- It shows the exact command on a Command tab. An Explanation tab says in plain words what the command will do. The fast model writes it as soon as the card shows.
- Two buttons: allow once, or deny. When the request names an action category, a third button, "Do not ask again", sits between them. It opens a dialog that names each action, links to its level in Settings and asks the person to confirm.
- The chat list shows a "Needs you" pill, and the nav rail a count badge.
- A request from a chat that is not on screen shows as a notice line that opens that chat.

### Project list and details

![Computer](screenshots/projects-computer-light.webp) ![Phone](screenshots/projects-phone-light.webp)

- The status and tag filters are one-tap chips, not drop-down menus.
- The status has a colour and a shape. A project in use shows an "In use" pill beside its status pill. "In use" takes the `.live` pill, so it differs from the green "Active". Its dot has no glow, as on "Unread": nothing runs.
- The list has two chip rows, Status and Use. Each row starts with its name in muted text, not with an "All" chip (#889). Each chip turns on and off by itself. Every chip on filters nothing. No chip on shows the projects with no value for that field. The list opens with Active, In use and Not in use on.
- Each clone is a card with its branch, its state and its chats.
- A project card shows the "Unread" pill while one of its chats has an answer that the person did not see.
- A project page has a "Projects" back button beside its title, on both sizes.
- A project page has a Things card below its facts. Each row has the name, why it waits in muted text, and a state pill with a word. "Show completed" is a check box. A name field and an Add button make a new Thing.

### Projects home

![Computer](screenshots/projects-home-computer-light.webp) ![Phone](screenshots/projects-home-phone-light.webp)

- With no project open, a computer shows a home page: Needs you, Recent, and the statistics of a time range. A phone shows only Needs you, above the list.
- The statistics are a timeline of the projects, a chart by month and the counts. A picker in the header sets their range: the last 12 months at first, a quick range, a year, all, or two days.
- The list title has two round icon buttons: Statistics and New project. Statistics opens a page with the statistics alone, so a phone shows them too. The page has a "Projects" back button.
- Each project of the timeline has one file type colour, by a hash of its folder name. An active bar is solid. A paused bar has faint stripes. A closed bar has soft dots, centred in the bar. Each lane fades in at its left edge, with any bar from before the range. The fade eases in and out, so its end shows no line.
- A project in use shows once, with a ring on the edge of its bar over any pattern, and "In use" in a pill inside the bar, so it reads on any pattern. The pill keeps the same space to the ring above, below and to the left. A solid bar in use softens its fill, so the ring shows. A bar too short for the pill keeps the ring only.
- The legend above the timeline shows the pattern of each bar. Active, Paused and Closed are chips with a checkbox: each shows or hides the projects of its status. Only Active is on at first. A project in use shows only when its status is on.
- The today line takes the accent. It runs across all the rows, with the date under it.
- The whole row has a tooltip that points at its bar: the title, the status and In use, the dates and the duration. While the pointer rests on a row, its lane darkens and the other bars dim.
- The chart has one point for day 1 of each month. Active is a solid green line with discs. Paused is a dashed amber line with squares. Closed is a dotted grey line with rings: it counts the projects that closed in the month before. A tap or a hover on a month shows its numbers in the legend.

### A chat in a clone

![Computer](screenshots/project-chat-computer-light.webp) ![Phone](screenshots/project-chat-phone-light.webp)

- The header shows the project, the clone and the branch.
- A "Project mode" chip shows that it is not an assistant chat.
- Each edit and each test run is a line in the step list.

### Eva's work

![Computer](screenshots/eva-work-computer-light.webp) ![Phone](screenshots/eva-work-phone-light.webp)

![Computer](screenshots/eva-work-thing-computer-light.webp) ![Phone](screenshots/eva-work-thing-phone-light.webp)

- The page has the layout of a Life page: the title, then one column (`client/things/EvaWorkView.tsx`).
- The list is the card of the Things of a project (`client/things/ThingList.tsx`), with "Show completed" and a field to add a Thing. A new Thing of Eva starts off.
- A Thing that is off shows an "Off" pill in place of its state.
- A Thing opens on its own page, with a back button to the list. The Thing view sits in a card.
- A Thing of Eva adds a switch beside its state pill, with "On" or "Off" in words. The switch acts at once.
- Its form calls the description the prompt, and adds the model, a fixed message and a file to send. It has no Reject.

### A Thing

![Computer](screenshots/thing-computer-light.webp) ![Phone](screenshots/thing-phone-light.webp)

![Computer](screenshots/thing-form-computer-light.webp) ![Phone](screenshots/thing-form-phone-light.webp)

- In a list of files, a Thing shows a checkbox (`.thing-mark`) in place of its type badge. The sign says the state, and the colour is the tone of the state pill. A dashed box has no known state.
- Files shows a `.thing.md` file in three modes: Formatted, Form and Raw. Edit changes the text from each mode. In the narrowest bar, Edit shows its icon alone, so the bar keeps one row.
- Formatted and Form share the top: the state pill, why the Thing waits in a `warning` callout, and the actions. Complete is `primary`. Delete is `danger`.
- Formatted is a page to read (`client/things/ThingFacts.tsx`), with no input. The title comes first, in `--text-xl`. After the actions come the description, a grid of facts on `--chip`, then the Needs, the Things to do first and the completions.
- Each fact has its name in `--muted` and its value in words. A field with no value takes no space. "When" always shows, also as "At any time". A finish that passed takes `--bad`, with an icon and a word.
- Form holds every field, with the shared `field` classes, `Segmented` for the duration and the importance (`ChoiceChips` with one value), and chips for the Needs and the days. Save is at the end of the form.
- Reject opens a dialog with the reasons of the original app. A reason opens the field that it changes.

### Things

![Computer](screenshots/things-computer-light.webp) ![Phone](screenshots/things-phone-light.webp)

- The icon is `todo`, a box with a check. The saved prompts take `clipboard`, and Cases takes `case`.
- The page of every Thing has the layout of a Life page: the title with the count, then the tools (`client/things/ThingsPage.tsx`).
- The tools are the search field of a Life page and a `Segmented` for the sort. The sort turns off while the person searches.
- A computer shows the filters in a card beside the list. A phone shows a "Filters" button with the number of chosen filters, and the filters in a sheet.
- Each section of filters is a `ChoiceChips` with several values. Each chip shows its count after the label, in `--muted`.
- The list reuses the rows of the Things card, with one more line: the place and the days left.
- The home session card and the Things card of a project link to the page with a `button-link plain`.

### Life pages

Cases, People, Inventory, Pets and Periods share one page layout (`client/life/LifeView.tsx`). Their icons are `case`, `people`, `box`, `paw` and `timeline`.

Cases, a case page, People, Inventory, Pets and Periods, on a computer and on a phone:

![Computer](screenshots/cases-computer-light.webp) ![Phone](screenshots/cases-phone-light.webp)

![Computer](screenshots/case-computer-light.webp) ![Phone](screenshots/case-phone-light.webp)

![Computer](screenshots/people-computer-light.webp) ![Phone](screenshots/people-phone-light.webp)

![Computer](screenshots/inventory-computer-light.webp) ![Phone](screenshots/inventory-phone-light.webp)

![Computer](screenshots/pets-computer-light.webp) ![Phone](screenshots/pets-phone-light.webp)

![Computer](screenshots/periods-computer-light.webp) ![Phone](screenshots/periods-phone-light.webp)

- The list is a column of cards, with a count, a search box and a segmented control (Open, Closed and All) where the kind has them. A card has the mark with initials and pills for the status, as Projects has.
- The page of an entity has the layout of the project page: a facts card, the steps of a case, the Things of a case, the text, the files beside it and an "Open in Files" link.
- A step that is late takes `--warn`: it waits for the person. Only a deadline that passed takes `--bad`. Both show a word and an icon too.
- A path of the vault in a text or a fact is a link, to the page of a Life entity that exists or to Files.
- The pages only read, except the Things card of a case, as on a project page. An empty page says how to ask Eva for a first entity.

### Setup and appearance

![Computer](screenshots/settings-computer-light.webp) ![Phone](screenshots/settings-phone-light.webp)

- Settings has its own list of sections on a computer.
- Each section page lists its cards: under the open section on a computer, at the top of the page on a phone. The entry of the card in view is marked.
- The setup is a ring with the steps left. The open step has the main button.
- Optional steps have another icon and colour, so they do not look like errors.
- Appearance has the colour picker and the theme.

### Widget layout

![Computer](screenshots/widget-layout-computer-light.webp) ![Phone](screenshots/widget-layout-phone-light.webp)

- Settings > Personalize > Widget layout places the widgets of the home page. Line tabs pick the computer or the phone layout: the shown tab has an accent line on the rule under the row.
- The preview is the home grid at a small scale: four columns on a computer, two on a phone. Each widget that is on has a box with its name and its size in columns × rows, in the mono font. `placeHome` places the preview and the home page, so the two never differ.
- On the computer tab, a row above the grid stands for the greeting row: the word "Greeting" in muted bold, and the header slot at its right. The slot has a dashed outline when it is empty or in the edit mode, and the accent outline with the soft fill while a box is over it. On the phone tab, the widget of the slot is a full-width box above the grid.
- The view mode is read only: chip-coloured boxes, and an Edit button at the right end of the tab row.
- Edit turns on the edit mode. Cancel and Done take the place of Edit. Each free cell is a dashed outline, with one spare row at the bottom. The boxes take the soft accent fill, a move grip at the top right, and a resize handle at the bottom right. A box that moves gets an accent ring and the card shadow.
- A box snaps to the cells as it moves, and never covers another box. The size label changes as the handle moves. The handle is 44 px on a phone. Reset to default shows only in the edit mode.
- Done is the main button. Nothing changes on the home page before it.

### Devices

![Computer](screenshots/devices-computer-light.webp) ![Phone](screenshots/devices-phone-light.webp)

- Computers lists each computer with the vault. A "Hub" pill marks the hub.
- "This one" marks the current computer and the current browser.
- "Log out every device" stands apart, in red.
- The new-device notice shows the code in the same type as the login page.
- On the Access page, a button copies the Tailscale address.

### When something goes wrong

![Computer](screenshots/problems-computer-light.webp) ![Phone](screenshots/problems-phone-light.webp)

- Offline: a crossed wifi in the warn hue takes the place of EVE's eyes on the visor, and the visor shows the news dot. The notification center shows "Eva does not answer" first in "Needs you", on the Problems tab. The box gives the most likely reason and a "Try now" button. The message stays in the box until Eva is back.
- The notification center has two tabs, each with a count in its label: Problems and Updates. Each open problem has "Remind me tomorrow" and "Dismiss". A snoozed or dismissed problem waits in the folded "Snoozed and dismissed (N)" list, in a calm grey box. It says its state in words, such as "Snoozed · Back tomorrow at 09:00", and has "Bring back".
- Note conflict: the two versions side by side, and clear buttons.
- Errors say what happened and what to do, with the button that does it.

### Updates

![Computer](screenshots/updates-computer-light.webp) ![Phone](screenshots/updates-phone-light.webp)

- Each version says in one sentence what changes.
- The button says exactly what happens: update and restart.

### Chat details and background tasks

![Computer](screenshots/chat-details-computer-light.webp) ![Phone](screenshots/chat-details-phone-light.webp)

- The inspector on a computer, and a bottom sheet on a phone, show the same content.
- Background tasks show their state with one word and one colour.
- The context lists each part that the agent reads before the conversation, by group: the system prompt, the instruction files, the skills and the note before each message. A tap on a part opens a dialog with its whole text.

## Update the captures

Update the captures in the pull request that changes how a page looks, so the guide never falls behind the code.

- Update them when a page of this guide gets a new part, a new layout or a new style.
- Do not update them for a change of a few words, a fix that no capture shows, or a page that this guide does not show.
- When you add a page to this guide, add its scene to `scripts/capture-design.ts`.

To update the captures:

1. Start a new demo server: `bun run test/e2e/serve-demo.ts`. The script adds chats to the demo, so use a new demo for each run.
2. Run `bun run scripts/capture-design.ts`. To capture some pages only, give their names, such as `bun run scripts/capture-design.ts docs/design/eve/screenshots chat settings`.
3. Look at each new capture before you commit it.

## Differences between the reference and the code

The redesign of #161 implemented the reference, with the differences below.

### Open gaps

Each open gap has an issue that closes it. No gap is open now.

### Differences on purpose

The pull requests of #161 and the owner chose these differences, each for the reason below. Do not copy these parts of the reference while the reason holds.

| Reference                                           | Today                                                                                    | Why                                                                                                    | Pull request     |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------- |
| A six-character pairing code with a dot, `K7Q·4MF`  | Four characters, with no dot.                                                            | Eva's codes have four characters, with no 0, O, 1 or I, so the person can compare them by eye.         | #183             |
| `+N −N` on each edit, and diffs in the chat         | Each edit is a plain step line.                                                          | No step carries line counts.                                                                           | #186             |
| Messages that wait while offline, and a retry time  | The text stays in the box, and the center has a "Try now" button.                        | The owner chose no message queue. The page retries every 2 seconds, so a countdown would only flicker. | #190             |
| A time on each background task                      | The state only, with one icon for every task.                                            | Eva keeps no time and no kind for a task.                                                              | #191             |
| Engine and model chips in the chat details          | Plain text.                                                                              | The composer changes the engine before the first turn, and the model between turns (#545).             | #191             |
| Update policy chips in the version dialog           | The policy lives in Settings only.                                                       | Each setting has one home.                                                                             | #206             |
| The last use of each device                         | The date when the device was allowed.                                                    | Eva stores only that date. A last use needs a new stored field and a write at each request.            | #205             |
| Fonts from the internet                             | Fonts bundled with the web client.                                                       | The executable must work with no internet access.                                                      | #182             |
| A glance of the neutral face                        | The neutral face only blinks.                                                            | The reference names `glance` keyframes that it does not define.                                        | #181             |
| Separate Telegram and Google sections               | One Connections section.                                                                 | #166 grouped them on purpose. Each still has its own setup step page.                                  | #197             |
| A time on each message, and a duration on the steps | Only the running turn shows its time. A stored turn keeps only the time when it ended.   | The owner closed #211: not a priority now.                                                             | (none)           |
| Settings in the phone tab bar                       | Eva's face is fixed. The person picks up to four other entries, and Settings can be one. | The visor opens the home page, which links to Settings. The person knows best which pages need a tap.  | #567, #761, #911 |
| Problem notices at the top of each page             | The notification center behind the bell of the home page.                                | The owner found the notices too large. The visor counts the problems, and the center lists them.       | #567, #761       |
| A "Create a project" suggestion in a new chat       | No project suggestion.                                                                   | The owner chose one way to make a project: the New project form, which can also create its repository. | #682             |
| The "Working" pill of a chat is blue and glows      | It is grey, and its dot breathes. A blue ring shows an unread answer.                    | Blue calls the person. A chat that only works needs nothing from them.                                 | #1583            |
| The "In use" pill has a glowing dot                 | The dot has no glow.                                                                     | A glow means that something runs now, as on a running step. A project in use runs nothing.             | #722             |

## Captures

The captures come from `reference.html` with Playwright and Chromium: the computer page at 1280 × 800 px and the phone screen at 390 × 824 px, with reduced motion, in WebP. Capture them again when the reference changes.
