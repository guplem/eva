# How Eva works inside

This page explains how Eva works inside: her parts, what happens when you send a message, and how she keeps your vault and your computer safe. Read it to understand Eva, or to start to change her code. You can also ask Eva herself: she reads this page when you ask how she works.

The code is the source of truth. When this page and the code disagree, the code is right, and this page has a bug. [AGENTS.md](../../AGENTS.md) holds the rules for the people and agents who change Eva.

## The big picture

Eva is one program that runs on a computer of yours. She does not think by herself. For each message, she starts an AI harness, such as Claude Code or pi, and sends it your text. She then shows the answer on each front end, and saves the vault to GitHub.

```text
 Phone or computer                 The computer that runs Eva
 ┌───────────────┐               ┌──────────────────────────────────────────┐
 │ Telegram      │──── internet ─┼─▶ Telegram bot ─┐                        │
 │ Web page      │── Tailscale ──┼─▶ local API ────┼─▶ core ─▶ engine ─▶ AI │
 │ Terminal      │───────────────┼─▶ local API ────┘     │                  │
 └───────────────┘               │                       ▼                  │
                                 │          vault (git) ◀─▶ GitHub          │
                                 └──────────────────────────────────────────┘
```

| Part          | What it does                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| **Core**      | Holds the chats, the projects, the settings, the vault sync, Eva's work, the alerts and the updates.   |
| **Engine**    | Runs one harness. Eva has two engines: Claude Code and pi. The core never knows which harness answers. |
| **Front end** | Shows the chats to you: Telegram, the web page and the terminal. Each front end shows the same chats.  |
| **Vault**     | Your notes, in a git repository. Eva pulls it before a turn, and saves and pushes it after the turn.   |

## One Eva on a computer

**One instance, one process.** An instance is one Eva with her own name, vault, logins and Telegram bot. Each instance runs as one core process. A computer can run any number of instances, such as one for each person.

**The instance folder.** Each instance keeps her files in her own folder: `eva-<name>` in `~/.config` (or in `XDG_CONFIG_HOME`) on Linux, or in `%APPDATA%` on Windows. The folder holds, among other files:

| File or folder | What it holds                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------- |
| `config.json`  | The settings of this computer, and every security setting. See [Settings](reference.md#settings). |
| `secrets.json` | The tokens. They never go in the vault.                                                           |
| `state/`       | The list of chats, the steps of each turn, the notification history and other state files.        |
| `engines/`     | The config folder of each harness, so each instance has her own logins.                           |
| `widgets/`     | A read-only copy of each widget.                                                                  |
| `logs/`        | The log files.                                                                                    |

Eva writes each state file atomically: she writes a new file, then renames it. She reads each file tolerantly: a broken file gives an empty value, never a crash.

**Programs are shared.** Every instance on a computer uses the same git, Claude Code, pi, uv, gh and Tailscale. Only the logins, the vault, the bot, the settings and the commit identity belong to one instance.

**The supervisor.** On Linux, a systemd user service starts Eva, and starts her again after a crash. On Windows, Eva's own supervisor (`eva supervise`) does this job, and starts at logon. On Windows, a small tray icon next to the clock shows her state.

## The layers of the code

Eva is written in TypeScript and runs on Bun. A release is one executable file. The code in `src/` has four layers:

| Folder           | What it holds                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| `src/shared/`    | Types, the events, the errors, and the seams. A seam is an interface that a test replaces.      |
| `src/core/`      | Eva's decisions: chats, modes, projects, vault, settings, alerts, widgets, updates.             |
| `src/engines/`   | One adapter for each harness: `claude-code/` and `pi/`.                                         |
| `src/frontends/` | The terminal (`cli/`), Telegram (`telegram/`), the local API (`api/`) and the web app (`web/`). |

`src/main.ts` only joins the layers. A check (`bun run arch`) refuses an import that crosses the layers in the wrong direction. For example, the core never imports an engine.

Eva starts each child program through a seam, with a timeout, and with a short list of environment variables. A child program gets only the secrets that it needs. For example, Claude Code gets your Claude login token, but never the Telegram token.

## What happens when you send a message

This is one turn of an Assistant chat:

1. **A front end sends your text** to the core. Telegram calls the core directly. The web page and the terminal call the local API. The web page gives each message an id. On a bad connection it sends the message again with the same id. The core keeps the recent ids of each chat in memory, and runs each id once while it runs. The page keeps its unsent messages in the session storage of the tab. After a reload, it sends each waiting message again with the same id.
2. **The core finds the chat.** A chat runs one turn at a time. A message that you send during a turn waits in line, and joins the next turn. Until that turn starts, the web app can take the message back by the id that it sent with it.
3. **Eva pulls the vault,** and takes a snapshot of it. The snapshot lets you undo the turn later.
4. **Eva builds the prompt:** her own prompt, your rules in `.eva/assistant.md`, your pinned files, your format settings and your widgets. A running chat keeps the prompt of its first turn. **Settings > Guide > What Eva reads** shows each text of her instructions in full, with the moment she reads it.
5. **The engine starts the harness** in the vault folder, with the model and the effort of the chat.
6. **The harness works.** The engine turns each step of the harness into an event, such as a tool call, a text part or a question to you. The core gives each event a sequence number, removes each secret from its text, and sends it to every front end.
7. **The turn ends** with exactly one end event: finished or failed.
8. **Eva takes a second snapshot, then saves the vault:** she commits each changed file and pushes the commit to GitHub.

Each front end shows the events in the order of their sequence number, never in the order of their time.

## The kinds of chat

Eva runs a chat in one of these modes. [Chats](reference.md#chats) and [Projects](reference.md#projects) explain them for daily use.

| Mode                     | Where the harness runs            | What Eva adds                                                                                      |
| ------------------------ | --------------------------------- | -------------------------------------------------------------------------------------------------- |
| **Assistant**            | The vault folder                  | Her prompt, her own skills (`eva-core`), the skills in the vault's `.eva/skills/`, and vault sync. |
| **Project, in a clone**  | `repos/clone-<n>/` of the project | Nothing, except `repos/AGENTS.md`. That file tells the chat where the project's notes are.         |
| **Project, in a folder** | The project folder in the vault   | No prompt. Eva turns off the harness's memory and hooks, and syncs the vault around each turn.     |

A project folder chat is a specialist, such as a gym coach, or a general project, such as a house build. Its `AGENTS.md` holds its only instructions.

A Project chat is a clean wrapper. It runs as if you opened the folder yourself. Eva hides every instruction file above the project folder, so the chat does not know that it runs inside Eva.

A Project chat cannot open the vault. Eva gives it a copy of each vault file that its message names as `@file:<vault path>`. The chat gets the name of the copy, never the vault path. A chat in a clone gets the copy in `clone-<n>/.mentions/`, outside every repository. A chat in a project folder reads a file of its own folder where it is. It gets each other file in `.mentions/<chat id>/` of its folder, and Eva removes the copies after the turn. The `.mentions/` folder of a project folder belongs to Eva: she empties it at the start of each turn in that folder, so a copy that a crash leaves goes too. The vault sync never saves a copy. Eva's prompt tells her to name each vault file of `eva work` this way.

**A model call** is one short question to a model, outside every chat, such as a name for a new chat. It runs with no tools, no settings and no saved session, because its text can come from other people.

**Chat names** come from the core, so every front end shows the same name. The first message sets the first line as the title at once. After each turn, the core asks `ChatNamer` whether the `chatNames` setting wants a name now. If so, a model call reads the turns that `turnsToRead` in `src/shared/chat-names.ts` picks. The drawing in Settings uses the same function. A chat gets a new title, and a fork a new fork name. Each record keeps two locks, `titleByHand` and `forkNameByHand`, and its newest automatic names. A rename by hand sets a lock. An automatic name never replaces a locked name.

## The engines

An engine adapter turns the harness's output into Eva's events, and turns Eva's settings into the harness's options. It reads only structured fields, never English text.

**Claude Code.** Eva runs the installed `claude` program through the Claude Agent SDK. She never puts `claude` inside her own executable. It uses your subscription login, or the API key of another provider, such as DeepSeek, through its Anthropic-compatible endpoint. It never uses an Anthropic API key. With a provider and its key, Eva gives Claude Code these values in its environment: the provider's web address, the key and the model of each tier. She then gives no subscription token. Claude Code uses the provider, also when a Claude login is saved in its folder. See [Claude Code with another provider](setup.md#log-in-to-your-ai).

**pi.** Eva runs `pi --mode rpc` as a child process, and reads its JSON output line by line. pi never runs inside the core process, so it never sees the secrets that it does not need. pi uses your own subscription login or API key, but never a Claude login. Eva adds small pi extensions for the approvals, the questions, the context, the subagents, the MCP servers and the shell sandbox. pi has no sandbox, so in a walled Project chat, Eva's extension turns each shell command into a call of `eva shell-sandbox`. That short process starts the library that Claude Code's sandbox uses, runs the one command in it, and stops. It starts in `/` and then moves to the chat's folder. Bun, the runtime of Eva's program, reads a `bunfig.toml` and a `.env` from the folder where it starts, and a `bunfig.toml` can run code first. The chat can write its own folder, so such code would run outside the sandbox. The core runs no part of the sandbox. Each shell command sees pi's environment, so Eva takes the Claude login and the Claude Code provider out of it. See [Limits of the wall](reference.md#limits-of-the-wall).

Each instance gives each harness its own config folder (`CLAUDE_CONFIG_DIR` and `PI_CODING_AGENT_DIR`), so two instances never share a login.

## The front ends

**The local API** listens on `127.0.0.1` only, on port 7420 by default. It serves HTTP for commands, a WebSocket for the events, and the web app. It sends the files of the web app and each JSON answer of 1 KB or more compressed with gzip. An answer that no browser may keep, such as a decrypted secret, stays uncompressed. The browser keeps each file with a hash in its name until an update, so a slow network loads the app fast after the first visit. Each request must have the right `Host` and `Origin`. The terminal commands, such as `eva chat` and `eva status`, use this API too.

**The web page** reaches the local API through `tailscale serve`. Tailscale makes the address work only on your own devices. Eva never uses a public tunnel. A new browser logs in with the token from `secrets.json`, or with a device login that you allow in Telegram, the terminal or another logged-in page. See [Logging in to the web page](reference.md#logging-in-to-the-web-page).

**The chat list** of the web page holds the facts of each chat, but not its turns. So a long history keeps the list small, and the page loads on a slow network. The page reads the list again after each turn and on each reconnect. The open chat and its forks read their own turns, with the steps of the recent turns. The page reads a chat again only when its turns changed.

**The Life pages** of the web page read `Life/` through the Life catalog, `src/core/life/life-catalog.ts`. It lists the entity folders of five kinds and reads the main file of each. It only reads. It writes nothing and follows no link. Each read has a size limit: a list reads only the start of each main file, and the page of one entity reads its text. A bad file gives a warning, never a failure. It skips secret and encrypted files. Eva redacts each text before it leaves the core, as for every other event. The Things card of a case writes through the Things routes, below.

**The pages of an answer** are HTML files that Eva writes in the vault. A `[[show: <path>]]` line in her answer names one, as `[[attach:]]` names a file to send. `src/shared/file-markers.ts` reads both. The web page shows the page in a sandboxed frame with scripts only and no origin, so the page sends no cookie and cannot read Eva's page.

- **The token.** The frame asks for a token (`POST /api/pages/frame`) only while it is in view, with a login. It loads the page from `/widgets/<token>/page.html`. At the load, it asks Eva whether the token served the page (`POST /api/pages/loaded`), and the token ends. A frame also loads after a 404, so a token that served no page gets a new one, up to 3 tries. Then the frame shows a note. A token lives 5 minutes, and at most 100 live. `resolveShownPage` in `src/core/pages/chat-pages.ts` checks the path at each request, with the rules of `[[attach:]]`: inside the vault, no clone, no secret, no encrypted file. It also needs the `.html` extension and 2 MB at most.
- **No network.** Each answer of a page carries its own Content Security Policy (`src/core/pages/page-policy.ts`). It allows inline script and style, Eva's theme file, and images from `data:` and `blob:`. It blocks every request, frame, worker, form and base address. The frame policy of the web page keeps the frame on Eva's `/widgets/` path. A policy does not block every channel, such as WebRTC or the DNS lookup of a link prefetch. So a page could still leak a little data by those ways.
- **Not a widget.** A page has no manifest, no permission and no way to talk to Eva. A widget keeps its own policy and sandbox.
- **A vault file in a tab.** **Open in a new tab** on the Files page loads `/vault/<path>` (#1371). The route has the checks of a download, and the login cookie reaches it. An HTML or SVG file gets the sandbox and the policy of a page, with no theme file. So its script has no origin and cannot act as the person. A PDF and a media file run no script, so they get no sandbox. Chrome refuses its PDF viewer in a sandbox. A request with no login goes to the file on the Files page.
- **Copy link.** The row under a page has **Copy link** (#1394). It copies the whole address of `/vault/<path>` for the file that the frame shows, the link of **Open in a new tab**. The tab gets the policy of a vault file, which allows no theme file, so the page shows its own colours. For a temporary page, the web page asks first, because Eva deletes the scratch file after 7 days and Save moves it. **Save first** opens `PageSaveDialog`, then copies the link of the path that Save answers.
- **An HTML file on the Files page** shows in the same frame, from the same token route (#1381). The page asks with `exact`: Eva then shows the file at the path, and never another page of its name. So the page and the code of an open file are one file. The frame has no Save and no Pin.
- **Save and Pin.** The name of a page is its whole path under the scratch folder. `src/core/pages/page-names.ts` works it out from the real path of the file, after links and `..` parts resolve, never from the text of the marker. Save refuses a marker that is a link, and checks each folder of `.eva/pages/` before it makes one. `src/core/pages/page-entries.ts` holds one rule for both places of a page: Eva uses a scratch file or a saved file only when each level from the vault root is a real folder, and the last a regular file, with no link. Save and Remove delete only such an entry, at its literal path in a page folder, through `deletePageEntry`. The old `Scratch/` folder and `.eva/scratch/` share one name space, so a page of one replaces the saved page of the same name from the other. Save (`POST /api/pages/save`) moves a page from `.eva/scratch/<name>` to `.eva/pages/<name>` (`src/core/pages/saved-pages.ts`), with the atomic write of `src/shared/files.ts`. It refuses each page that `resolveShownPage` refuses, so a page with a secret never waits for a sync that leaves it out. The stored answer still names the scratch path. So `resolveShownPage` shows the scratch file while it exists, because it is the newest version, and the saved file of the same name once it is gone. This rule keeps no state, and a later edit of the saved file shows in every old answer. Save of a new scratch page replaces an older saved page of its name, and never writes over a folder or a link. The `show-page` skill tells Eva to edit a saved page in `.eva/pages/`, or where its record leads, and to give a new page a name that is free in both folders. Remove (`POST /api/pages/remove`) deletes only a page in `.eva/pages/`, whatever it holds, and unpins it from each chat. Pin (`POST /api/sessions/<id>/pin`) saves the page, then stores its saved path in the `pinnedPage` field of the chat record. Only a chat with Eva pins: the core refuses a Project chat with `page_not_pinnable`. A record from before the field has no pin. The `page_pinned` event tells every device. After each turn, the web page loads each page of the chat again, so a change by Eva shows. Save and Pin give a page no new permission.
- **Save in a folder of the person.** Save takes a folder (#1379), and the web page asks for it in `PageSaveDialog.tsx`. For a folder other than `.eva/pages/`, `savePage` writes the page with the checks of a new file on the Files page (`newEntryPlace` in `src/core/files/file-browser.ts`): no clone, no git data, no secret name, no place in `.eva/`, and no scratch folder. The page keeps the last part of its name. Save then writes one record, `.eva/pages/<name>.json`, with the version of the format, the vault path of the page, the time of the save and the SHA-256 of the saved bytes (`src/core/pages/page-places.ts`). `resolveShownPage` reads the scratch file first, then the file in `.eva/pages/`, then the record. A page from a record shows as a note, so Pin stores the path of the file and makes no copy, and the Files page removes it. Eva trusts no record, because an agent can write one. The path must be plain text from the vault root, outside `.eva/`, with the file name of the page, and with no link at any level. The file then passes the checks of each marker. A record that fails, and a record of a file that the person moved, show the page as gone. Save replaces a file only when the record of the same page names it, and the file still has the bytes of the record. So a record that outlived its page, or one that an agent wrote, never leads Save over another file. Save refuses the vault root. It deletes only in the page folders: the scratch file, and the copy in `.eva/pages/` or the record, so a name has one saved place. Save with no folder, as Pin sends it, keeps the page with its older version while Save may replace that version, and uses `.eva/pages/` otherwise. When a save moves a page, `PageKeeper.save` moves each pin of it (`repinEverywhere`). Remove also deletes a record beside the page. `POST /api/pages/places` answers the folders that the chooser suggests: the folder of the older version, the project folder of the chat, the folders of the 5 newest records, and the favorite folders. The read of the records stops after 2,000 entries and 8 levels, and follows no link. Each one passes the checks of Save first. Eva keeps no list of recent folders. "Tell Eva" puts a text in the message box of the chat through the store of unsent texts (`fillSuggestion`), and sends nothing.

**Read aloud on Eva's computer** uses Piper, a speech program, with a few voices for each language. The first voice of a language is a woman's voice, because Eva is a woman. Piper has no woman's voice in Portuguese. The Read aloud card installs Piper in Eva's own folder and downloads each voice to `speech/` in the instance folder. Each file has a pinned checksum. Eva never uses a `piper` on the PATH: on a Linux desktop, that name is often a mouse settings program. The page sends one part at a time to `POST /api/speech`, with 1,000 characters at most. Eva runs Piper for one part at a time and answers a WAV file. The page plays it in an `<audio>` element, and gets the next part while one plays. Piper gives no word times, so the highlight moves by the share of the audio played. A part with no voice on Eva's computer gets `voice_unavailable`, and the page reads it with the voice of the device. That part also starts the download of the first voice of its language, so the next reading uses Piper. The Play button of a voice in the card sends `voice` instead of `language`, so any voice on the computer can play its sample. Piper has builds only for Linux on x64 and arm64, and Windows on x64.

**Telegram** runs only on the hub. The bot talks only to the one Telegram chat that you paired. Each Telegram topic is one Eva chat. The bot keeps its request cards in memory. After a restart, a press on an old card still answers a waiting request, and the press tells the bot which message to edit. The `approval_resolved` event says `stopped` when the person stopped the turn. The bot follows its token: a save on the Settings page starts, restarts or stops it, with no restart of Eva.

- `telegram-bot.ts` reads each update, checks who sent it, and picks its handler. A typed command goes to `telegram-commands.ts`, a pressed button to `telegram-presses.ts`, a chat event to `telegram-events.ts`, and a text, voice note or file to `telegram-inbox.ts`. Each feature has its own file beside them, and `telegram-parts.ts` connects them.
- At each start, the bot reads itself with `getMe` and sets itself up (`telegram-setup.ts`). It turns on topics in the private chat once for each bot, and sets its description once, only when the bot has none: it reads `getMyDescription` and `getMyShortDescription` first. The bot state file keeps these steps by bot id, so a choice that the owner makes later in BotFather stays. It gives the paired chat the whole command menu, and everyone else only `/start` and `/help`. These calls run apart from the poll loop, so a slow or refused call never holds the first messages.
- Each new Bot API field falls back to the old path when Telegram refuses it. When Telegram refuses a button color or a copy button by name, the message goes again without them. When that works, these fields stay off for the process. A refused topic color does the same for topics. A refused menu for the paired chat gives everyone the whole menu.
- The poll loop runs a command and a button at once. A voice note and a file download take time, so they run apart from the loop. Each topic keeps one line of such work, so a later text never overtakes them.
- Telegram sends each photo of an album as its own update, with the same `media_group_id`. The bot gathers them until 1.5 seconds pass with no new photo. Then it sends one message to the core, so the album starts one turn.
- The bot reads its own name with `getMe` at its start, or at the first update when that read failed. A command with the name of another bot, such as `/stop@other_bot`, is then not for Eva.

**A Telegram answer** with a table, a heading or a task list outside code goes as a rich message (`sendRichMessage`), with the model's Markdown (`src/frontends/telegram/telegram-rich.ts`). The classic HTML shows these badly. Every other answer goes the classic way below: it is the proven path, and a wrong rich render gives no error. Rich Markdown follows GitHub Markdown, but it also reads `$` as math, `==` as a mark, `||` as a spoiler and Telegram's own tags. So Eva escapes these outside code, and the text shows as on the web page. A rich message takes 32,768 characters and 500 blocks. A longer answer goes in several messages, split between blocks, and only the last one makes a sound. When Telegram refuses a rich message with a 4xx answer that is not a 429 or a gone topic, Eva sends the same answer at once in the classic way below. A rich message that still fails after the retries of an outage also goes the classic way, with the rest of its answer. A refusal that names the method, or a 404 or 405, means that Telegram or the app has no rich messages. After two such refusals in a row, or five refusals of any kind in a row, she sends classic messages only, until a restart. A refusal of one answer's content, such as too many blocks, sends only that answer the classic way. A rich message that Telegram takes starts both counts again. The setting `telegram.classicMessages` also turns rich messages off.

**A classic Telegram answer** goes as HTML, in parts. Telegram counts its limit of 4,096 characters after it reads the HTML, so Eva splits the answer after she converts it. A long table or code block goes in parts too, and each part of a table repeats its header. Only the last part of an answer makes a sound. When Telegram refuses a part, Eva sends it again as plain text. She sends a message again after a short outage of Telegram (a 5xx answer), and a file again when Telegram asks her to wait (a 429 answer). When Telegram says that a topic is gone, Eva moves its chat to the main chat and sends the message there.

**The other Telegram texts** of the bot, such as command replies and the page line, go as classic messages with no link preview. A tailnet address has no preview, and Telegram's servers must not fetch it. The usage limit line holds its reset time in a `<tg-time>` tag, so the app shows it in the phone's time zone. An older app shows the text inside the tag. The `/evawork` list keeps plain times in the vault's time zone: that list is plain text, and its edits too.

**The live preview in Telegram** uses `sendMessageDraft` (`src/frontends/telegram/telegram-drafts.ts`). Telegram shows a draft for about 30 seconds, and removes it when the bot sends a message. So the draft is only a preview: the finished blocks still go as messages, rich or classic as the sender picks, in the chat's order.

- The bot reads the `text_delta` pieces of a turn. Each chat gets one draft call per second at most. Its topics take turns. A draft with no change goes again at the typing interval, so it never expires. An empty draft shows "Thinking…" at the start of a turn and during a tool call. After a sent block, no draft comes until the next piece or tool call. No API call removes a draft, so a "Thinking…" at a quiet end of the turn would stay for up to 30 seconds.
- The draft is the HTML of the existing converter. It escapes all text and adds only tags that it closes, so a half-written code fence or table is still valid. A text longer than 4,096 characters shows its end. A marker line that is still being written stays out. A run of Eva's work shows "typing" and no draft, because it can end quiet, with no message that removes the draft.
- A draft call never waits in the order of the messages, and nothing waits for it. Only the answer at the turn end, and a request card, wait for a draft call that still runs, for 1.5 seconds at most. So a late draft never shows over them.
- The draft has `can_stop` true and `keep_on_stop` false: a tap on **Stop** removes the preview. Telegram then sends a `stopped_message_generation` update. The bot reads only the paired chat and only a draft id of a running turn. The draft id names the turn, so the tap stops exactly that turn, as `/stop` does, whatever thread id the update holds.
- The preview needs a private chat (a positive chat id). In a group, with `telegram.classicMessages`, or after Telegram refuses a draft, the chat shows "typing". A refusal that says the chat cannot have drafts turns the preview off for that chat until the bot starts again: a 403, 404 or 405, or a description that names the method or a chat that is not private. Any other refusal, such as a gone topic, ends only that draft. A refusal for a draft that already ended changes nothing. Each chat logs each kind of failure once. A refused HTML draft goes again as plain text. A 429 skips the draft and waits for its `retry_after`. A network error skips only that draft.
- A message that waits behind a running turn gets a 👀 reaction with `setMessageReaction`. A failure is silent. A refusal that names the reaction or the method, or three refusals in a row, turn the reaction off until the bot starts again. A deleted message refuses its reaction too, so one such refusal changes nothing.

**The note of a sent file** is a line that the core makes and the front end adds to the person's message, such as `[The person sent a file, saved as <path>]`. The agent reads the path there. `src/shared/received-files.ts` writes the note and reads it back, so the web page shows the file instead of the note. Stored messages hold this text, so a new wording must keep the old one readable.

**Marker lines** carry the extras of an answer, such as `[[attach: <path>]]` for a file and `[[reply: <text>]]` for a suggested reply. A marker is plain text, so every engine can write it, and the core stores it with the answer. Each front end reads the lines with one shared parser, `src/shared/file-markers.ts`. The parser removes them from the text that a chat shows. It also applies the limits of the suggested replies: 4 replies, 60 characters each. A streamed line that can start a marker waits until it is complete, so `eva chat` never shows a marker either. Telegram keeps the buttons of the suggested replies in memory only: after a restart, an old button says that its reply is gone.

## The vault

**Eva owns the vault sync in her own code.** No harness hook does it. The sync:

- Pulls before each turn that works in the vault, then commits and pushes after it.
- By default, runs an idle sweep every minute, and a pull every 5 minutes. The settings can change both. No sync step runs during a turn in the vault.
- Never enters `Projects/*/repos/`: each clone has its own git.
- Never loses a change. On a conflict, Eva stops the pushes and asks you to pick a version. See [Vault conflicts](reference.md#vault-conflicts).
- Leaves out a file that looks like a secret, and tells you. See [Encrypted files](reference.md#encrypted-files).

**The vault layout is a contract.** A project is `Projects/YYYY-MM-DD-HHmm-name/`. Its clones are in `repos/clone-<n>/<repo>/`. Eva's own files are in `.eva/`, such as the hub claim, Eva's work and the vault settings. The person can move the About me note and the Life kind folders with the `lifePlaces` setting. Every reader calls `readLifePlaces` (`src/core/settings/life-places.ts`), and the web app gets the places with the status. The defaults are `lifeKindPlaces` (`src/shared/life-kinds.ts`). Every other folder belongs to the vault's map, `AGENTS.md`. The rules of projects live in `Projects/AGENTS.md`, which an Assistant chat reads when it works in `Projects/`. A Project chat never sees it, because Eva hides each instruction file above the project folder. So Eva's prompt and skills name only the fixed places, and a test checks it. Each chat gets a block that names the places, built once at its first turn.

**The places that Eva needs.** `missingVaultPlaces` (`src/core/vault/vault-places.ts`) checks `.eva/assistant.md`, `Projects/` and the About me note. It also checks each Life kind folder, at the places of the setting. An older folder of a kind, such as `Life/Objects`, counts. Each place has the structure version that brought it. It counts only from that version, so an Eva update never warns an old vault. Give a new fixed place the version of its upgrade. Every computer checks at start and after each sync step. It also checks after a change of the places and after an upgrade step. It reports the `vault_places` alert. The machine report leaves the alert out, as it leaves out `vault_structure`, so the phone hears it once from the hub. While a place is missing, each new Assistant chat gets a `[Vault places missing: …]` line, built once per chat. `EssentialPlaces.create` (`src/core/vault/essential-places.ts`) pulls, then writes what a new vault has for each place inside the sync queue, then saves. It never overwrites a file. It writes no structure record: a vault without one reads as version 2, so its upgrade stays on offer. A running turn saves the files at its end. The web page, Telegram and `eva vault-places create` all call it.

**Things.** A Thing is a file `<Name>.thing.md` with a YAML header, in the folder of its project or case, or in `Life/Things/`. Eva's own Things live in `.eva/Things/`. `ThingsService` (`src/core/things/things-service.ts`) does every operation on the Things, the Needs and the session. It reads the files again each time, and changes them only through the engine. A broken file never stops the others. [Thing files](../things-files.md) describes the format. The `eva things` command (`src/frontends/cli/things-command.ts`) runs `ThingsService` in its own process, on the vault of the machine, so it works when Eva is stopped. After a change, also a partial one, it posts the Thing paths that it wrote to `POST /api/things/changed` of the running Eva of the machine (#1426). A change of the session or the Needs posts an empty list. The post is best effort, with a short timeout. On the hub, Eva syncs each of these Things with its calendar event at once. She trusts no path: she syncs only a Thing that she finds in the vault. A satellite only tells its pages, and the hub syncs the event at its next pass, after the vault sync. Eva's `things` skill teaches her the command. `src/core/things/outside-import.ts` copies the JSON of the outside Things program into files for `eva things import`, which the `things-migration` skill runs. `src/core/things/thing-view.ts` holds the view of a Thing and the due-soon rule, for every front end.

**Things in the web app.** `src/core/things/thing-requests.ts` serves the web app with the same readers as `eva things`, so the client parses no value. `GET /api/things?folder=` lists the Things below a project or a case folder. `GET /api/things/thing?ref=` gives one Thing, the Needs and the other Things that a dependency can name. `POST /api/things/change` creates, edits, completes, removes a completion, rejects, deletes or restores a Thing. Each change runs under the vault lock. It goes through the `ThingsService` of the person in `Things`, so its calendar event follows. A change names the version of the Thing, a hash of its fields, its name and its description. A newer Thing answers `file_changed`. The calendar data that Eva writes stays out of the version, so it is no conflict. The state of each card is for the time left in the session, else for no time limit (`viewThing`, #1452), so `eva things` and every page agree. A card also gives the minutes left. While a session runs, each view reads its Things again each minute (`followSession`), because no event says that the time ran out. Eva redacts the name and the description, and refuses to change one in which she hid a secret. The client shows a `.thing.md` file in the Thing view (`ThingView.tsx`) as its formatted view, and lists Things in `ThingList.tsx`. `GET /api/things/all` gives every Thing of the person for the Things page (`ThingsPage.tsx`, #1440), also a finished and a deleted one, with each completion state that it fits, its last change, its place in the order of `compareForSorting` and its days left. The page filters, searches and sorts in the browser with `src/core/things/thing-search.ts`, the rules of the search page of the original app, so a tap needs no request. The text search ranks the Things by similarity with `src/core/things/fuzzy-match.ts`, a port of the `fuzzywuzzy` matcher of the original (#1450). After each change of the Things, from any front end or from `eva things`, Eva sends the event `things_changed` to each open page, but not to the terminal chat (`Things.onChanged`). One operation sends one event, also when it writes more than one file. `ThingsService` reports a Thing write with `onChange`, and a write of the session or the Needs with `onSessionChange`. The page reads its Things again, also after a reconnect. The Thing view keeps a form that the person types in, and shows the "Load again" problem instead.

**The session on the home page.** `src/core/things/session-requests.ts` serves the Things card of the home page (#1413). `GET /api/things/session` gives the active Thing, the time left, the end, what a pick would give now, and the other Things that can be done now. `ThingsService.previewPick` computes the pick without a write, with the Things that only an unmet Need holds back. `POST /api/things/session` starts, changes or ends the session, asks for another Thing (`pickActive` with the active Thing to avoid), or completes, rejects or deletes a Thing. After a change that ends the active Thing, it picks the next one. The end is a clock time in the person's time zone. When that time has passed today, it means tomorrow. Each change runs under the vault lock. The page gets each Need name and folder in its redacted form. The core maps a name back to the Need or the folder that it hides. It refuses a new name that holds a secret. `eva things` writes the same `Session.md` from another process and tells Eva, so the card (`ThingsSessionCard.tsx`) reads the session again at the `things_changed` event. A change on another machine comes only with the vault sync, so the card also reads the session every 30 seconds and when the page shows again.

**Calendar events of Things.** `ThingCalendar` (`src/core/things/thing-calendar.ts`) gives each narrow Thing of the person an event in Eva's own Google Calendar, with no AI turn. A narrow Thing has less than 24 hours between its start and its finish, and is not deleted or finished. The sync talks to Google through a port, `GoogleThingCalendar` (`src/core/google/google-thing-calendar.ts`).

- `.eva/things-calendar.json` names the calendar and its Google account, so a new hub finds the same calendar.
- The `calendar` key of the Thing holds the event ID and the `etag`: Google's mark that changes at each edit of the event.
- `ThingsService.onChange` syncs one Thing at once. A change of `eva things` on the hub syncs at once too, through `Things.reportChanged`.
- A pass syncs every Thing at the start of each round of Eva's work, below.
- A new `etag` with a new title or time means that a person edited the event. The pass writes the title and the time into the Thing, and sends the news `thing_calendar_change:<id>`. When Eva changes the Thing before the pass, the Thing wins: the sync of that Thing rewrites the event and sends a news line. The sync keeps no copy of the Thing as it was, so the pass cannot see a hand edit of the file or a change on a satellite. When one of them and an edit of the event come between two passes, the event wins. A change on the hub that lands during the pass still wins: the pass reads the Thing again before it applies the event.
- The same `etag` with a changed Thing rewrites the event.
- A missing event opens the question `thing_calendar:<id>`: create the event again, complete the Thing, or clear its start and finish. A new calendar, made because the old one is gone, gets every event again with no question.
- The pass deletes each event of Eva's calendar that no Thing links.
- Only the hub syncs. Each write waits for the vault lock, which keeps it out of a sync step, and for the end of a turn or a vault upgrade. Meanwhile, the sync keeps its own link in memory. So Eva never mistakes her change for a person's edit.
- With no right to write, Eva sends `thing_start:<id>` at each start, from a check that runs each minute.

**Eva's work.** `EvaWorkRunner` (`src/core/things/eva-work-runner.ts`) runs Eva's own Things, in `.eva/Things/`, with no AI turn to choose them. It is always on, on the hub. The schedules of older Eva versions live here too: a vault migration turned each entry of `.eva/schedules.json` into a Thing of Eva that keeps the schedule id as its id, and deleted the old file (git keeps it).

- A round runs at the start, then once in each interval of the setting `evaWork.intervalMinutes`. A check each minute reads the setting, so a change applies within one minute.
- Each round first runs the calendar pass of the person's Things, outside the vault lock.
- Then, on the hub only, the round asks the engine for the first ready Thing (`ThingsService.nextReady`). Eva's work has no session: no end, every Need met, no avoided folder and no minimum importance.
- A Thing with the header key `enabled: false` never runs. Else the run sends the header key `text` as a message, then the vault file of the key `file`, with no model turn. Then, when the Thing has a prompt, a fresh chat named after the Thing answers it. The prompt is the body of its file, always. The key `standard` only marks a body that came from a prompt that ships with Eva (`src/core/things/standard-prompts.ts`). The key `model` picks the model. `[[quiet]]` hides the answer.
- The runner tells the front ends when a run starts and when it ends with something to tell. Telegram keeps one topic for each Thing of Eva, found by its id. `/stop` in the topic stops the run.
- A run completes the Thing when it starts, with the time of the start, so a run that stops halfway, such as in a restart of Eva, does not run again. `[[done]]` completes it for good (`ThingsService.completeForGood`), also when it repeats.
- The real id of a Thing and its completion go through the vault lock, so a sync step never loses them. The round skips its Things during a vault upgrade.
- A run that fails removes its completion (`ThingsService.removeCompletion`), and sends the alert `eva_work:<id>`. The next round tries again, and a success clears the alert.
- Each Thing runs at most once in a round. A Thing that stays ready, such as one with no wait, runs once in each round. The round ends when no Thing is ready.

**The Start menu on Windows.** Windows Search reads no `.gitignore`, so Eva gives it one exclude rule for each entry that git ignores, each `.git` folder and each secret file. A PowerShell script, `src/core/files/windows-search.ps1`, changes the rules with no administrator rights. Its save can hang for hours, so it runs in a child process with a one-minute timeout, and saves only after a change. When git cannot list the ignored files, Eva keeps the old rules, so a secret file never enters the index.

**The template.** Each new vault gets the files of `templates/vault/`. Some files are template parts, such as the text actions. The body of a Thing of Eva with the key `standard`, such as the morning briefing, is a part too. Eva keeps a template part up to date, but never overwrites a part that you changed. A larger change to the vault's folders is a vault upgrade. See [Vault structure](reference.md#vault-structure).

**Migrations.** A new Eva can change the format of a stored file. A migration in `src/core/migrations/` makes that change once, on each computer or in the vault. Only the hub migrates the vault.

## Several computers

Two or more computers can run Eva with the same vault. The vault names the hub in `.eva/hub.json`. The hub runs the Telegram bot, Eva's work and the vault migrations. Each other computer is a satellite: it syncs the vault, but stays quiet in Telegram. Each computer reports its open problems in `.eva/machines/<computer>.json`, and the hub shows them. See [Several computers](reference.md#several-computers).

## Safety

- **Remote access only through Tailscale.** The local API listens on the computer itself. Tailscale gives the address to your devices only.
- **Settings have homes.** Your personal settings live in the vault. The settings of the computer, and each security setting, stay in `config.json`. An agent can edit the vault, so Eva never reads a security setting from it. The levels of the actions that reach other people are a preference, so they live in the vault. An agent can edit them, so Eva asks you before an agent changes them.
- **Secrets never reach a front end.** The `Redactor` removes each known secret, and each common token shape, from the text of each event and log line.
- **The file wall.** A Project chat cannot open the vault, the other projects or Eva's folder. On Linux and macOS, a sandbox also walls the shell of the chat, with either engine, when the computer can run it. See [What a chat can reach](reference.md#what-a-chat-can-reach).
  Each chat folder gets its own temporary folder in `/tmp/eva-<user id>/`, and the wall closes it to every other chat. Claude Code gets it in the variable `CLAUDE_CODE_TMPDIR`, and keeps its own folder `claude-<user id>` inside it. Claude Code uses that folder only when its path has 44 bytes or less. Otherwise Claude Code uses the shared `/tmp/claude-<user id>`. So the root is the literal `/tmp`, and each chat's folder has a short name. A user id of more than 9 digits makes the path too long.
- **Trust of a clone.** A clone of an unknown repository runs with its hooks, project settings and MCP servers off, until you trust it.
- **Eva's own git.** Eva runs her own git outside the sandbox, with the GitHub login. Before each of her git calls in a clone, she checks the repository. She refuses one whose git data or own config could make git start a program. Her git never enters a submodule, so a nested repository that a chat makes in the vault runs nothing either.
- **Signed updates.** See below.

## Updates

After the checks pass on `main`, the release workflow publishes a release when a change alters the executable. The commit prefixes decide the version number. The workflow signs the list of checksums with a key that only it holds. Eva checks the signature before she replaces her executable, so a changed download never runs.

Eva installs an update only when no chat runs a turn. Your update policy decides which releases she installs by herself. An Eva that runs from a git checkout updates with a fast-forward of `main`. See [Updates](reference.md#updates).

## Problems and alerts

Each problem has a stable key. Eva tells you when a problem starts, once a day while it lasts, and once when it ends. Each problem names the button or the command that fixes it, so you can fix most problems from your phone. See [Problems and alerts](reference.md#problems-and-alerts).

## Where to look in the code

| To understand                                                 | Read                                                                               |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| How the parts join                                            | `src/main.ts`, `src/core/eva.ts`, `eva-options.ts`                                 |
| One turn of a chat                                            | `src/core/sessions/session-manager.ts`                                             |
| What the status of Eva holds                                  | `src/core/eva-status.ts`                                                           |
| The modes                                                     | `src/core/modes/`                                                                  |
| What an engine must do                                        | `src/shared/engine-port.ts`, `src/shared/events.ts`                                |
| The vault sync                                                | `src/core/vault/vault-sync.ts`, `vault-upkeep.ts`                                  |
| The hub and the satellites                                    | `src/core/instance/hub.ts`, `hub-role.ts`                                          |
| What the vault must hold, its upgrades and its template parts | `src/core/vault/essential-places.ts`, `structure-upgrades.ts`, `template-parts.ts` |
| The migrations of stored files                                | `src/core/migrations/migrations.ts`, `vault-migrations.ts`                         |
| The secret files of the vault and their notices               | `src/core/vault/vault-encryption.ts`, `secret-notices.ts`                          |
| The alerts and their state files                              | `src/core/alerts/alert-center.ts`, `saved-alerts.ts`                               |
| The settings                                                  | `src/core/settings/home.ts`                                                        |
| The local API and its guards                                  | `src/frontends/api/local-api.ts`                                                   |
| The routes of the local API, one file for each module         | `src/frontends/api/routes/`                                                        |
| The updates                                                   | `src/core/updates/`                                                                |
| The widgets                                                   | `src/core/widgets/`, [docs/widgets.md](../widgets.md)                              |
| The engine of Things, a copy of the Things app's engine       | `src/core/things/engine/`, `tools/things-golden/README.md`                         |
| The Thing files, the Needs and the session                    | `src/core/things/`, [docs/things-files.md](../things-files.md)                     |
| Voice notes, read aloud on Eva's computer, and their models   | `src/core/voice/`, `src/frontends/web/client/voice/read-aloud-local.ts`            |
| What the previous version learned                             | [docs/lessons-from-v1.md](../lessons-from-v1.md)                                   |

Many folders have their own `AGENTS.md` with the rules of that part. Code comments cite a lesson as "lesson N", and an issue as "#N".
