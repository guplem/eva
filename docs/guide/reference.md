# Eva reference

Every command and setting, for when the [README](../../README.md) is not enough. In Telegram, type `/` to see every command. On a computer where Eva runs from source, type `bun run eva` where this page says `eva`.

## Commands

Run these on the computer where Eva runs. Eight commands need Eva to run: `status`, `link`, `open`, `devices allow`, `chat`, `projects`, `work` and `vault-upgrade`. The other commands also work when Eva is stopped.

| Command                           | What it does                                                                                                                                                                                 |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eva setup`                       | Asks each question again. Enter keeps the current answer.                                                                                                                                    |
| `eva setup --non-interactive`     | Reads each answer from an `EVA_*` variable, for scripts.                                                                                                                                     |
| `eva doctor`                      | Checks the tools that each feature needs, and says how to install each one.                                                                                                                  |
| `eva`                             | Runs Eva in this terminal (the service does this for you).                                                                                                                                   |
| `eva service install`             | Starts Eva now, by herself each time you log in, and again after a crash.                                                                                                                    |
| `eva supervise`                   | Runs Eva, and starts her again after a crash (the start at logon on Windows does this for you).                                                                                              |
| `eva status`                      | Starts with "All good" or the problems, then the running process, sync, updates, local page, phone address, tool versions and Telegram pairing code. Says so when Eva does not run.          |
| `eva link`                        | Shows the address that opens Eva on your phone and other computers.                                                                                                                          |
| `eva open`                        | Opens Eva in this computer's browser, already logged in, with no code or token.                                                                                                              |
| `eva devices allow <code>`        | Allows the device whose page shows this code.                                                                                                                                                |
| `eva chat`                        | Talks to Eva in this terminal. Type `/rename <title>` to name the chat, `/exit` to leave.                                                                                                    |
| `eva chat --project <id>`         | Talks to a project's coding agent, or to a general project or a specialist in its folder. `--clone <name>` picks the copy of the code, such as `clone-0`, when it has no open chat.          |
| `eva chat --model <model>`        | Picks the model: `smart`, `balanced` or `fast`. Without it, the model from the settings.                                                                                                     |
| `eva chat --engine <engine>`      | Picks the engine: `claude-code` or `pi`.                                                                                                                                                     |
| `eva projects [words]`            | Searches your projects. `status:active`, `status:paused`, `status:closed`, `status:in-use`, `status:current`, `status:any` and `tag:work` filter them. `"#work"` works too, with the quotes. |
| `eva work <project> <request>`    | Gives work to a project; a coding agent does it in a free copy of the code, or a chat in the project folder.                                                                                 |
| `eva sync`                        | Gets other computers' notes, then saves and pushes this computer's notes.                                                                                                                    |
| `eva update [version] [--check]`  | Installs what the policy allows, or the version given. `--check` only looks.                                                                                                                 |
| `eva hub`                         | Makes this computer the hub, which runs Telegram and the reminders.                                                                                                                          |
| `eva vault-upgrade <step>`        | The steps of a [vault structure upgrade](#vault-structure): `start`, `finish`, `drop` or `undo`. The Assistant runs them; you can ask it in plain words.                                     |
| `eva settings`                    | Lists every setting; `(vault)` marks the settings that every computer shares.                                                                                                                |
| `eva settings get <key>`          | Shows one setting, such as `updates.frequency`.                                                                                                                                              |
| `eva settings set <key> <value>`  | Changes one setting, such as `eva settings set updates.frequency weekly`.                                                                                                                    |
| `eva version`                     | Shows Eva's version. `eva --version` and `eva -v` do the same.                                                                                                                               |
| `eva help`                        | Shows every command. `eva --help` and `eva -h` do the same.                                                                                                                                  |
| `eva --instance <name> <command>` | Runs the command for the Eva with this name, as `EVA_INSTANCE=<name>` does. Without it, `eva` asks which Eva, or uses the only one.                                                          |

In Telegram, type `/` to see these commands, each with a short note:

| Command             | What it does                                                                  |
| ------------------- | ----------------------------------------------------------------------------- |
| `/new`              | Starts a new chat in a topic of its own.                                      |
| `/chats`            | Continues a chat from the web page or the terminal here: see [Chats](#chats). |
| `/rename <title>`   | Renames this chat and its topic.                                              |
| `/stop`             | Stops Eva's work in this chat.                                                |
| `/delete`           | Deletes this chat everywhere, with its topic.                                 |
| `/status`           | Shows Eva's state: "All good", or the problems.                               |
| `/projects [words]` | Searches your projects, as `eva projects` does.                               |
| `/schedules`        | Lists the schedules.                                                          |
| `/link`             | Shows the address that opens Eva on any device.                               |
| `/sync`             | Syncs the vault now.                                                          |
| `/conflicts`        | Picks a version of each note in a vault conflict.                             |
| `/update`           | Checks for updates, or picks a version of Eva.                                |
| `/logs [count]`     | Shows the last warnings and errors, 20 by default.                            |
| `/restart`          | Restarts Eva, after you confirm.                                              |
| `/help`             | Shows the commands.                                                           |

## Settings

Eva keeps her settings in two places, and her tokens in a third:

- **Your settings live in your vault,** in `.eva/settings/settings.json`, so every computer with the vault uses the same ones.
- **This computer's settings live in Eva's home folder** (`~/.config/eva-<name>` on Linux, `%APPDATA%\eva-<name>` on Windows, where `<name>` is the name of this Eva), in `config.json`.
  - **The settings that decide who may open Eva, and what an agent may do, are always computer settings.** The table marks them "(security)". Eva's AI agent edits the vault as part of its work, so these never live there.
  - **The levels of the actions that reach other people are your preference, so they live in the vault.** An agent can edit the vault. So Eva asks you before an agent changes these levels. See [Actions that reach other people](#actions-that-reach-other-people).
- **Tokens live in `secrets.json`** in Eva's home folder, never in the vault: `githubToken`, `telegramBotToken`, `claudeOauthToken`, `claudeProviderKey`, `localApiToken`, `googleOauthClientId` and `googleOauthClientSecret`. Eva also keeps there the key of her web push notifications, which she makes by herself.

In the vault:

| Setting                            | Default                                                                                                                                                         | What it does                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `timeZone`                         | Asked at setup                                                                                                                                                  | The time zone of the reminders, and of the time in each message.                                                                                                                                                                                                                                                                                                                                                              |
| `language`                         | Asked at setup                                                                                                                                                  | The language of Eva's answers, such as `Spanish`.                                                                                                                                                                                                                                                                                                                                                                             |
| `units`                            | From setup                                                                                                                                                      | `metric` or `imperial`. `null`: not set.                                                                                                                                                                                                                                                                                                                                                                                      |
| `clock`                            | From setup                                                                                                                                                      | `24h` or `12h`: the form of each time that Eva writes and shows. `null`: 24-hour.                                                                                                                                                                                                                                                                                                                                             |
| `weekStart`                        | From setup                                                                                                                                                      | The first day of the week, `monday` to `sunday`. `null`: Monday.                                                                                                                                                                                                                                                                                                                                                              |
| `lifePlaces`                       | `Life/About me.md`, `Life/Cases`, `Life/People`, `Life/Inventory`, `Life/Pets`, `Life/Periods`                                                                  | Where the About me note (`aboutMe`) and each Life kind (`cases`, `people`, `inventory`, `pets`, `periods`) live. Each path starts at the vault root. Change one in **Settings > Vault and sync**, or with `eva settings set lifePlaces.cases Matters`. A place cannot be inside `.eva`, `.git` or `Projects`, or inside another place. The About me note must be a `.md` file.                                                |
| `sync.pullIntervalMinutes`         | `5`                                                                                                                                                             | Minutes between two fetches of other computers' notes. `null`: only before each chat turn.                                                                                                                                                                                                                                                                                                                                    |
| `sync.sweepSeconds`                | `60`                                                                                                                                                            | Seconds between two saves of changed notes.                                                                                                                                                                                                                                                                                                                                                                                   |
| `updates.frequency`                | `daily`                                                                                                                                                         | How often Eva looks for a new version: see [Updates](#updates).                                                                                                                                                                                                                                                                                                                                                               |
| `updates.install`                  | `minor`                                                                                                                                                         | What Eva installs by herself: see [Updates](#updates).                                                                                                                                                                                                                                                                                                                                                                        |
| `widgets.checkIntervalMinutes`     | `30`                                                                                                                                                            | Minutes between two update checks of your own widgets, 5 at least. Other widgets: once a day.                                                                                                                                                                                                                                                                                                                                 |
| `engines.default`                  | `claude-code`                                                                                                                                                   | The engine of a new chat: `claude-code` or `pi`.                                                                                                                                                                                                                                                                                                                                                                              |
| `engines.defaultModel`             | `opus`                                                                                                                                                          | The model of a new Assistant chat: `opus` (Smart), `sonnet` (Balanced) or `haiku` (Fast).                                                                                                                                                                                                                                                                                                                                     |
| `engines.defaultEffort`            | `medium`                                                                                                                                                        | The effort of a new Assistant chat: `low`, `medium`, `high`, `xhigh` or `max`.                                                                                                                                                                                                                                                                                                                                                |
| `engines.projectDefaultModel`      | the value of `engines.defaultModel`                                                                                                                             | The model of a new Project chat, also one from `eva work`.                                                                                                                                                                                                                                                                                                                                                                    |
| `engines.projectDefaultEffort`     | the value of `engines.defaultEffort`                                                                                                                            | The effort of a new Project chat.                                                                                                                                                                                                                                                                                                                                                                                             |
| `engines.pi.models.<model>`        | `null`                                                                                                                                                          | The pi model of each of the 3 tiers, such as `openai/gpt-5`. `null`: pi's own default. In Settings, the field suggests the models of your pi logins.                                                                                                                                                                                                                                                                          |
| `outwardActions.<category>`        | `ask`                                                                                                                                                           | The level of one kind of action that reaches other people: `allow`, `ask` or `deny`. See [Actions that reach other people](#actions-that-reach-other-people).                                                                                                                                                                                                                                                                 |
| `answerTimeouts.permissionMinutes` | `10`                                                                                                                                                            | Minutes that a permission waits for your answer, 1 to 720. `null`: no limit of its own, up to the 12-hour end of the turn. See [Time to answer](#time-to-answer).                                                                                                                                                                                                                                                             |
| `answerTimeouts.questionMinutes`   | `null`                                                                                                                                                          | Minutes that a question of the AI waits for your answer, 1 to 720. `null`: no limit of its own, up to the 12-hour end of the turn. See [Time to answer](#time-to-answer).                                                                                                                                                                                                                                                     |
| `chatSuggestions`                  | `null`                                                                                                                                                          | The message suggestions of an empty chat, up to 5. `null`: Eva's own list. See [Optional features](#optional-features).                                                                                                                                                                                                                                                                                                       |
| `chatNames`                        | `{ "enabled": null, "model": "haiku", "everyTurns": 10, "lastTurns": 3, "samplePercent": 30, "sampleMax": 15, "includeFirst": true, "readEarlierNames": true }` | How a model names the chats: `enabled` (`null`: on, unless an empty `chat-names.md` from before turned the names off), `model` (the tier), `everyTurns` (Eva asks again after every this many turns; `0`: only after the first answer), `lastTurns`, `samplePercent` and `sampleMax` (the turns that the model reads), `includeFirst` and `readEarlierNames`. See [Optional features](#optional-features).                    |
| `google.email`                     | `null`                                                                                                                                                          | The Google account. The Google login sets it.                                                                                                                                                                                                                                                                                                                                                                                 |
| `readAloud`                        | `{ "speed": 1, "scope": "last", "autoRead": "voiceNote", "languages": [], "engine": "browser" }`                                                                | How the web page reads Eva's answers aloud: `speed` (0.5 to 3, default `1`), `scope` (`last` message or the whole `turn`), `autoRead` (`never`, `voiceNote` or `always`), `languages` (codes such as `es`; empty: Eva's answer language, then the browser's languages) and `engine` (`browser`: the voice of each device; `local`: Piper on Eva's computer). The **Read aloud** card in **Settings > Personalize** sets them. |
| `voice.language`                   | `null`                                                                                                                                                          | The language of voice notes, such as `es`. `null`: whisper finds it.                                                                                                                                                                                                                                                                                                                                                          |

On this computer:

| Setting                                              | Default                                    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vaultPath`                                          | `vault` in Eva's home folder               | The vault folder.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `machineName`                                        | The computer's name                        | This computer's name in `.eva/hub.json`.                                                                                                                                                                                                                                                                                                                                                                                        |
| `port`                                               | `7420`                                     | The port of the web page on this computer: the number at the end of its local address.                                                                                                                                                                                                                                                                                                                                          |
| `projectRoots`                                       | `[]`                                       | More folders of projects, beside `Projects/` in the vault.                                                                                                                                                                                                                                                                                                                                                                      |
| `sync.enabled`                                       | `true`                                     | `false` stops the automatic vault sync on this computer, and the status says so. "Sync now" still works.                                                                                                                                                                                                                                                                                                                        |
| `engines.claudeCode.executable`                      | `null`                                     | The program that starts Claude Code. `null`: `claude`.                                                                                                                                                                                                                                                                                                                                                                          |
| `engines.pi.executable`                              | `null`                                     | The program that starts pi. `null`: `pi`.                                                                                                                                                                                                                                                                                                                                                                                       |
| `engines.claudeCode.permissionMode` (security)       | `auto`                                     | How a Claude Code chat asks before an action. `auto`: Claude Code asks only about risky actions. `bypassPermissions`: Claude Code skips its own checks, so most actions run with no question. The levels of the actions that reach other people still apply in Assistant chats. A repository that Eva does not trust always uses `auto`.                                                                                        |
| `engines.claudeCode.provider`                        | `null`                                     | An Anthropic-compatible provider for Claude Code, such as DeepSeek: `baseUrl`, and the model of each tier in `models` (`opus`, `sonnet`, `haiku`). Subagents use the `haiku` model. Eva uses it only with the key `claudeProviderKey`, instead of the Claude subscription. Then Claude Code shows no 5-hour or weekly limit. The web address needs `https://`. A half provider is refused. Set it in **Settings > AI engines**. |
| `telegram.allowedChatId`, `telegram.allowedUserId`   | Set when you pair the chat                 | The Telegram chat, and the person in it who may act.                                                                                                                                                                                                                                                                                                                                                                            |
| `telegram.setupDismissed`                            | `false`                                    | `true`: you do not use Telegram, so **Settings > Setup** marks the Telegram step as skipped. The **I do not use Telegram** button on that step sets it. A saved bot token ends the skip.                                                                                                                                                                                                                                        |
| `git.name`, `git.email`                              | `null`                                     | This Eva's commit name and email. `null`: the GitHub account's, then your git settings.                                                                                                                                                                                                                                                                                                                                         |
| `trust.trustedRepositoryOwners` (security)           | `[]`                                       | More GitHub owners whose repositories Eva trusts at once. Their own agent settings then apply. Eva trusts her own GitHub login without it.                                                                                                                                                                                                                                                                                      |
| `google.services` (security)                         | `calendar`, `drive`, `contacts`, `tasks`   | The Google services that Eva may use. `gmail` is the fifth choice. Tick them on the Google card.                                                                                                                                                                                                                                                                                                                                |
| `google.access.<service>` (security)                 | `readonly`                                 | The access level of each service. Calendar, Drive and Contacts take `readonly` or `full`. Tasks also takes `manage`, which cannot delete. Gmail takes `readonly`, `organize`, `drafts`, `send` or `full`. Log in to Google again after a change.                                                                                                                                                                                |
| `taskApp.command` (security)                         | `null`                                     | The command that prints the data of your task app, for the widget input `eva-task-app`: a program and its arguments, such as `["/usr/local/bin/task-feed", "--today"]`. `null`: no task app. See [The task app command](#the-task-app-command).                                                                                                                                                                                 |
| `voice.modelPath`                                    | `voice/ggml-base.bin` in Eva's home folder | The whisper.cpp model. Voice notes stay off without it. The **Voice model** card in **Settings > Updates** sets it. The next voice note uses the new model.                                                                                                                                                                                                                                                                     |
| `voice.vadModelPath`                                 | `null`                                     | A whisper.cpp model that finds the silence, so that whisper skips it.                                                                                                                                                                                                                                                                                                                                                           |
| `voice.whisperExecutable`                            | `whisper-cli`                              | The whisper.cpp program.                                                                                                                                                                                                                                                                                                                                                                                                        |
| `voice.ffmpegExecutable`                             | `ffmpeg`                                   | The ffmpeg program.                                                                                                                                                                                                                                                                                                                                                                                                             |
| `speech.piperExecutable`                             | `null`                                     | The Piper program, for read aloud on Eva's computer. `null` uses Eva's own copy, which the **Read aloud** card installs.                                                                                                                                                                                                                                                                                                        |
| `speech.voices`                                      | `{}`                                       | The Piper voice of each language, such as `{ "es": "es_ES-davefx-medium" }`. A language with no voice here reads with its first voice on the computer. The **Read aloud** card sets it.                                                                                                                                                                                                                                         |
| `remoteAccess.tailscaleServe`                        | `true`                                     | Publishes the web page to your Tailscale devices at start.                                                                                                                                                                                                                                                                                                                                                                      |
| `remoteAccess.allowedTailscaleIdentities` (security) | `[]`                                       | The Tailscale accounts that may ask for a device login. `[]`: only the owner of this computer.                                                                                                                                                                                                                                                                                                                                  |
| `remoteAccess.hostNames`                             | `[]`                                       | More host names that reach the web page, beside `127.0.0.1` and the Tailscale name.                                                                                                                                                                                                                                                                                                                                             |

Change a setting on the web Settings page, or with `eva settings set`. The update frequency, the update policy, the vault fetch, the widget check interval, the levels of the actions that reach other people, the trusted repository owners, the model and effort of new chats of each kind, the chat names, and the formats (`language`, `units`, `clock` and `weekStart`) apply at once: a new chat and the web page use them. Any other change applies at the next restart.

- **Tokens:** log in to GitHub and Claude Code on the Settings page, or paste their tokens there. Paste the Telegram token and a provider key for Claude Code there too. The page never shows a saved token again. Press **Test** to check it. Then press **Restart Eva**, so that chats and the vault sync use it too. A card with a done login shows a green panel. Its **Log out** button removes the login, after a warning. Its **Log in again** button shows the steps again. A paired Telegram bot shows **Disconnect** and **Set up again** instead.
- **Test buttons:** each one makes a small, real check. The engine Test sends one tiny prompt, so it uses a little of your subscription, or of your provider's credit.
- **A device that you allowed** has the same control as the terminal of Eva's computer: it can change every setting and token, apart from the task app command. If you lose a phone, tap "Log out every device" on the Settings page.
- **The guide:** **Settings > Guide** shows this page, the setup guide, [How Eva works inside](how-eva-works.md) and **What Eva reads**, with a search. **What Eva reads** shows each text of Eva's instructions in full, grouped by when she reads it. A **?** beside a setting or an alert opens the guide at the part that explains it.
- **The choice of navigation entries** stays in each browser too, so a phone and a computer can differ. See the **Life pages** item under Optional features.
- **Theme and long file names** stay in each browser, so a phone and a computer can differ. A file name that does not fit on one line loses its middle, unless you pick its start or its end in **Settings > Personalize**.

### The task app command

A widget can show your tasks from the task app that you use, through the input `eva-task-app` ([the widget contract](../widgets.md#the-task-app)). Eva does not know the task app. For the recommended task app, see [Recommended task app: Things](setup.md#recommended-task-app-things). You give Eva a command that prints the data of your task app:

- Write a small program that reads your task app and prints one JSON document on its output. Keep its own login in Eva's home folder: the program finds the folder in the variable `EVA_HOME`.
- Write the command in `config.json` in Eva's home folder, such as `"taskApp": { "command": ["/usr/local/bin/task-feed", "--today"] }`. Or run `eva settings set taskApp.command '["/usr/local/bin/task-feed","--today"]'` while Eva is stopped.
- Eva reads the command at each run, so a change applies with no restart.
- When `config.json` is not valid, Eva runs no command. The widget shows that the tasks are not there now, and Eva's log names the reason.
- **The command runs with Eva's rights.** So the Settings page, a web request and a widget cannot set or change it, and the vault never holds it. Set it yourself, in Eva's home folder. An Assistant chat asks you before it changes `config.json`, by a file tool or by a shell command that names the file and Eva's home folder.
- **Put no secret in the arguments.** The Settings page can read this computer's settings.
- Eva runs the command with no shell, in her home folder, with `EVA_HOME`, the variables that each program needs to run, such as `PATH` and `HOME`, and the proxy variables, such as `HTTPS_PROXY`, `NO_PROXY` and `SSL_CERT_FILE`. It gets no other variable of Eva, and no token. She stops it after 20 seconds, or when it prints more than 1 MB. She keeps its answer, or its failure, for 1 minute. She never starts a run while the last one has not ended.
- When the command fails, the widget shows that the tasks are not there now. Eva's log names the reason, but never what the command printed.

## Several computers

Eva works on several computers with one vault, with no role to set.

- **The hub** is the one computer that runs the Telegram bot and the reminders. The first computer that starts with the vault becomes the hub. The vault names it in `.eva/hub.json`.
- **A satellite** is any other computer with the vault. It keeps the vault up to date and serves its own terminal and web page, but stays quiet in Telegram.
- **See every computer** in **Settings > Devices > Computers**. The list comes from the vault, so each computer shows the same one. It marks the hub, and the computer whose page you see.
- **A computer with an older Eva** than the vault does not change the vault's settings, reminders or hub until you update it. Its web page shows a warning, and the hub sends it to Telegram.
- **Problems on a satellite** reach Telegram through the hub. Each computer writes its open problems to `.eva/machines/<computer>.json` in the vault, and the hub sends them. A vault sync problem cannot travel this way: it shows on that computer only.
- **A computer that you cannot reach:** snooze or dismiss its problem from any device. See [Problems and alerts](#problems-and-alerts). A snooze or a dismiss on that computer reaches the hub too. A choice on the hub stays until that computer changes its own choice.
- **A computer that is off** sends no news. When its report is more than one day old, its alerts say so, such as "laptop last reported 5 days ago, so the problem may already be fixed".
- **A computer that no longer runs Eva** still has its file in the vault, and the hub keeps its alerts. Ask Eva in a chat to delete the file.
- **Move the hub** with **Make this machine the hub** in **Settings > Devices > Computers**, or `eva hub` on the new hub. The old hub stops its bot and reminders at its next vault fetch (5 minutes by default).
- **Two Evas on one computer** work too, one for each person: see [More than one Eva on a computer](setup.md#more-than-one-eva-on-a-computer).

## Updates

Eva looks for a new version every day by default (`updates.frequency`: `off`, `hourly`, `daily` or `weekly`). She installs it only when no chat is running, then restarts.

Each version has three numbers, `MAJOR.MINOR.PATCH`. A fix raises the last number, a new feature raises the middle one, and a change that can break something raises the first one. The update policy (`updates.install`) chooses what Eva installs by herself:

| Value             | Eva installs by herself                                       |
| ----------------- | ------------------------------------------------------------- |
| `patch`           | Fixes only.                                                   |
| `minor` (default) | Fixes and new features. She does not install a major version. |
| `major`           | Every release. A major version can break things that work.    |

The policy lives in the vault, so every computer follows the same one. When the policy does not install a newer version, Eva sends one Telegram message for it, and the status names it. When the vault needs a newer Eva than this computer runs, Eva installs at least that version, whatever the policy says.

- **Installed as one executable** (a GitHub release): Eva takes the newest signed release that the policy allows.
- **Installed from source** (`git clone`): Eva takes the newest version of `main`, and runs `bun install` when the dependencies changed. The policy does not apply. She never touches a copy with your own changes, your own commits, or another branch.
- **Check and install:** the **Check and install** button in Settings, `/update` then **Install** in Telegram, or `eva update`. Eva installs what the policy allows, at once. The **Version** row of the **Status** card on the Settings home page leads to this button. It shows **Install** when a version waits, and **Check** when none does.
- **Update to a version:** the **Update to a version…** button in Settings, a version button under `/update` in Telegram, or `eva update 1.2.0`. Eva shows what the update brings, breaking changes first. She never installs an older version.
- **Install a tool:** the **Versions** card in **Settings > Updates** has an **Install** button for each missing tool: Claude Code, pi, uv or gh. **Log in with GitHub** also installs a missing or old gh first.
- **Update a tool:** the same card shows the newest version of each tool when it is newer than yours, with an **Update** button. When Eva cannot read the newest version, the **Update** button stays. For Claude Code, Eva follows your update channel. Its **Update** button runs `claude update`, and shows the result under the table. Eva installs or updates one tool at a time, and only when no chat is running. A gh older than 2.40 shows as too old, because Eva's GitHub login needs a newer one.
- **Claude Code from a package manager:** if you installed Claude Code with a package manager, such as npm, update it with that tool.

## Vault sync

Eva saves the vault to GitHub by herself. [Settings](#settings) gives the default of each interval:

- She gets other computers' notes before each chat turn, and at the interval in `sync.pullIntervalMinutes`.
- She saves and pushes after each turn, and at the interval in `sync.sweepSeconds` when something changed.
- **Sync now:** the **Sync now** button in **Settings > Vault and sync**, `/sync` in Telegram, or `eva sync`.
- **Files that Eva does not save:** a file that holds a secret but is not a secret file, such as a `.env` with a token, and any file over 50 MB, because GitHub refuses files over 100 MB. `eva status` and the Settings page name them.
- **Encrypted files:** Eva encrypts each secret file before she saves it, such as `.env.local`, a `.pem` or a `.key` file. Your vault remote never gets its plain text. See [Encrypted files](#encrypted-files).

### Encrypted files

Your vault can hold secrets, such as API keys, but only encrypted. Eva encrypts each secret file before each save, in place, under the same name. An agent that opens it sees only her first line: "Encrypted by Eva. Open this file in Eva's Files page to read it."

- **The vault password.** Setup asks for it twice, for a new vault. For an existing vault, set it in **Settings > Vault and sync > Encrypted files**. It needs at least 12 characters. It opens every secret file, so it never goes in one. Nobody can recover it: keep it on paper, and in a password manager. Until the vault has a password, Eva keeps each secret file on this computer and saves none of them.
- **Which files.** The defaults are `.env.local`, `.env.*.local`, `.env.secrets`, `*.secrets`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `.npmrc`, `.pypirc`, `.netrc`, `secrets.json`, `credentials.json` and `client_secret*.json`. A plain `.env` and `.env.example` stay plain: keep only values that are safe to share in them. A plain `.env` with a key or a token stays out of each save, and the phone says so. A vault from before this feature keeps its plain `.env` files outside `Projects/` on each computer, as before: move a secret into a `.env.local` file to sync it.
  - The Settings card shows each default with a switch, and your own patterns, in `.gitignore` syntax, such as `Life/Health/**`. Eva keeps your changes in `.eva/secret-files` in the vault.
  - A new pattern encrypts its files at once. A pattern that you take out keeps its files encrypted until you confirm it from an unlocked device. Then Eva decrypts them, and your vault remote gets their plain text. A new pattern or a new default can encrypt a file that was already plain on your vault remote. Then the phone gets the same notice as for the Encrypt action, once for each file.
  - **Encrypt any file.** In **Files**, choose **Encrypt** in the menu of the file. Eva adds `.eva-secret` to its name, such as `photo.jpg.eva-secret`, encrypts it at once, and saves the vault. The pattern `*.eva-secret` always applies: Settings shows it with no switch, so nobody can turn it off.
    - Eva refuses a file that she must keep plain: a file in `.eva/`, in a `Scratch/` folder or in a clone, any `AGENTS.md`, `.gitignore` and `.gitattributes`. She also refuses a folder, a file that is secret already, a file over 25 MB and a name that is taken. The vault needs a password first. A changed key needs your confirmation in Settings first.
    - Update Eva on every computer of the vault first. An older Eva does not know `*.eva-secret`, so she can save such a file plain.
    - The old versions of the file stay plain in the git history, and Eva never rewrites it. When a plain version already reached the vault remote, the question says so before the change. After it, the phone gets one notice that names the file, once for each file. Change each key or password in such a file. Mark the notice as read to close it. A notice from another computer closes for good only in Eva on that computer.
    - To rename an encrypted file to a `.eva-secret` name, such as `photo.jpg.secrets` to `photo.jpg.eva-secret`, use **Rename**. Each other rename of a secret file stays refused.
  - **Decrypt a `.eva-secret` file.** Open it in **Files** and unlock the tab. Then choose **Decrypt** in the file menu, or tap **Decrypt** beside **Download** for a file that is not text. Eva writes the plain file under the name without `.eva-secret`, deletes the encrypted file, and saves. The plain text then goes to your vault remote.
    - Eva refuses these new names. Rename the file first.
      - A name that another pattern covers, such as `server.key`.
      - A plain env name, such as `prod.env`.
      - A name that is taken, or that the vault's `.gitignore` lists.
      - A name that agents or git read, such as `AGENTS.md`.
    - Eva also refuses a file in a clone, and a file that holds a key or a token: the save would leave the plain file out.
    - Eva refuses a file that she sealed under an unrelated name, or a copy that sits beside its original: an agent may have copied another secret to a harmless name. A file that you renamed by hand from `.secrets` still decrypts.
    - A file of another pattern, such as `notes.secrets`, has no **Decrypt**: change the pattern in Settings.
  - Eva never encrypts `.eva/`, any `AGENTS.md`, `.gitignore` or `.gitattributes`, so the Assistant always works. Keep no secret in those files. The secret patterns still apply inside `.eva/scratch/`: Eva refuses to send such a file there, and the Files page and the search mark it as secret.
- **Where each secret goes.** The vault map tells Eva:
  - The master password and the recovery kit of your password manager go on paper and in an encrypted file in the vault. They never go inside the manager.
  - A secret that you use to log in, to pay, or in a hurry away from Eva goes to your password manager. Examples are the recovery codes of an account and a card PIN. With no password manager, it goes to a secret file.
  - Any other secret goes to a secret file beside its item or project, such as a software licence key.
- **Read a file.** Open it in **Files** on the web page and type the vault password. This browser tab can then open encrypted files for 8 hours, until you press **Lock**, or until Eva restarts. Eva decrypts only for a device that logged in with a code or a link, never with the token. Telegram never shows an encrypted file. A browser on Eva's own computer keeps its login and its unlock in your browser profile, where an agent that runs as you can read them: press **Lock** when you are done there.
- **Change the password** in the Settings card. Eva makes a new key for the new password and encrypts every file again, so the old password opens no file that Eva encrypted after the change. Each device must unlock again. Eva makes no change until a sync with the remote works, so a file from another computer does not stay on the old key. A file that another computer still put on the old key moves to the new key at the next unlock.
  - Old commits still hold the old key, and the old password opens them. So when you think someone knows the old password, also change the secrets in these files, such as an API key.
  - The old key signs the new one: it adds a proof that only the old key can make. So each other computer that shares the vault trusts the new key by itself after its next sync, with no question. An Eva from before this feature cannot read that proof, so update every computer first. A password change on such an older Eva also drops the older keys, so a file still on one of them stops opening.
- **A key that changed with no signature** of the key that a computer trusts stops new encryption on that computer. The phone asks you to confirm it in Settings. Your own password change always signs its key, so such a key may be someone else's. Do not confirm it unless you know why it changed, such as an older Eva that made it.
  - A limit: someone who knows the old password can also sign a key with the old key. A computer that has not synced your change yet would trust such a key. So after a leak, change the password at once.
- **Before an update of this feature,** a secret may already sit in old commits of the vault, on its remote and on each computer. Change such a secret. Update Eva on every computer that shares the vault.

### Vault conflicts

A conflict happens when two computers change the same lines of a note before they sync. Eva never deletes a change. She stops pushing, names the notes, and sends an alert.

To fix it from your phone:

1. Send `/conflicts` in Telegram, or open **Settings > Vault and sync** on the web page of the computer with the conflict.
2. For each note, tap one button:
   - **Keep mine:** keep this computer's version.
   - **Keep theirs:** keep the version that the other computer pushed.
   - **Keep both:** keep this computer's version, and put the other version in a copy beside the note, such as `Plan (conflict copy).md`.
3. After the last note, Eva pushes again by herself.

No pick loses a version. Git history keeps both versions of a note that was committed on both sides. An edit that was not committed yet stays in git's stash, which Eva never drops.

Only the hub runs Telegram, so `/conflicts` shows the hub's conflicts. For a conflict on another computer, open that computer's web page.

This needs git 2.38 or newer on the computer with the conflict. With an older git, the alert says so.

## Vault structure

The vault structure is how the folders and notes of your vault are organized. `.eva/vault-structure.json` records its version. A vault with no record follows version 2. An Eva update never changes the structure of your vault: it only tells you that a new one exists. The notification center shows a warning until you dismiss it or update the vault, and your phone gets one message. Its **Open Settings** button opens the card below. The first new Assistant chat after it can mention it too.

Eva reads two places at fixed paths: `.eva/` and `Projects/`. Keep them where they are. You can move the About me note and the folders of the Life kinds (cases, periods, people, inventory and pets) with the `lifePlaces` setting: Eva then reads and files notes at the new place, and her prompt names it. Eva never moves your notes herself. When the old place still holds notes, she offers to move them with `git mv`, and moves them only after you say yes. You can move or rename any other folder: the vault's `AGENTS.md` says where each one is, and Eva follows it.

**Settings > Vault and sync > Vault structure** shows your version, the newest one, and what changes. To upgrade, press **Update the vault** there or under the Telegram message, or ask the Assistant. Only the hub upgrades the vault, and only with the automatic sync on. Eva's `vault-upgrade` skill then works with you, in one chat:

1. It reads your vault and plans each move, with no change yet.
2. It asks every question in one message: your own changes to the template files and where to keep them, where the facts of About me go, each deletion, the schedule changes, and where each git-ignored file goes. In yolo mode, it decides where each note goes by itself. Otherwise it shows the whole plan for your yes.
3. It makes a backup tag in git, such as `before-v3`, and pushes it. It pauses the sync on the hub and works on a branch, such as `upgrade-v3`. It moves each note with `git mv`, so the note keeps its history, and checks the result against a list of every file. Your _Personal rules_ section of `AGENTS.md` stays as it is.
4. After your yes, it merges the branch and records the version. Then the sync runs again. When a note changed on both sides, Eva keeps both versions, the other one in a copy beside the note.

Notes that other chats or your phone write during the upgrade are kept. Before the merge, ask the Assistant to drop the upgrade: the vault stays as it was. After the merge, ask it to undo the upgrade: the vault goes back to how it was before, with the notes written since.

## Problems and alerts

Eva sends each alert to your Telegram chat when the problem starts. She sends it again once a day while it lasts, and once more when it ends. Telegram itself can be the problem, so the open problems also show on the web page.

To open the notification center, tap Eva's face in the menu, then tap the bell at the top right of the home page. When a problem needs you, the line under the greeting says so. Tap that line to open the center too.

The center has two tabs:

- **Problems** lists each problem that needs you, with the button that fixes it, and each setup step that is left. Its label counts them. It opens first when something needs you.
- **Updates** lists what Eva told you in the last 30 days: news, the problems that ended, and one-off warnings. Its label counts the unread updates. Tap an entry to read what it means. **Mark all as read** reads every update. It changes no problem.

Each open problem has two more buttons, also for a problem of another computer:

- **Remind me tomorrow** hides the problem until 09:00 tomorrow, on the clock of your device. Then it needs you again, and Eva sends its alert again.
- **Dismiss** hides the problem until it becomes an error, or until it ends and starts again.

A snoozed or dismissed problem moves to the folded **Snoozed and dismissed** list. A snoozed problem shows when it comes back, such as "Back tomorrow at 09:00".

- Eva's face stops showing the problem, on every device that opens this Eva.
- Eva sends no daily reminder for it. `/status` still counts it.
- Press **Bring back** to return it to the list of problems that need you.

From a phone: `/status` shows the problems and the version of Eva and each tool, `/logs [n]` shows the last `n` warnings and errors (20 by default), and `/restart` restarts Eva after you confirm. The Settings page has a **Restart Eva** button too. Its **Updates** section shows the version of Eva and each tool.

| Alert                                | When                                                                                                                         |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| The vault sync stopped on a conflict | Two computers changed the same note: see [Vault conflicts](#vault-conflicts).                                                |
| The vault sync failed                | A git step failed two times in a row, for example on a full disk or a refused push.                                          |
| The vault cannot reach GitHub        | The vault was offline for more than 30 minutes.                                                                              |
| The update check or install failed   | The checks failed for 2 hours or more, or an install failed. A failed install keeps the old version.                         |
| The Claude Code update failed        | The alert names the reason. Chats keep the old version of Claude Code.                                                       |
| A reminder failed to run             | The alert names the reminder.                                                                                                |
| Eva started after an unclean exit    | A crash or a power cut stopped her. Send `/logs`.                                                                            |
| Eva cannot read Telegram             | Another program uses the bot, or Telegram failed for over 15 minutes.                                                        |
| The vault sync is paused             | The vault is on another branch. Fix it, then send `/sync`.                                                                   |
| An engine login expired              | Chats with that engine fail. Log in again in **Settings > AI engines**.                                                      |
| An engine program is missing         | Chats with that engine fail. Press **Install** in **Settings > Updates**, then **Restart now**.                              |
| The vault needs a newer Eva          | This computer does not change the vault's settings, schedules or hub until you update Eva there.                             |
| A migration failed                   | The files stay as they were. Eva tries again at the next start.                                                              |
| Encrypted files need you             | No vault password, a key that changed, or a secret file that stays out of the save: see [Encrypted files](#encrypted-files). |
| Eva cannot save your location        | The header of `Life/About me.md` has a problem. Eva keeps the location until you fix it.                                     |
| A project shell can read the vault   | The sandbox of project chats does not work here: see [Set up the sandbox](#set-up-the-sandbox).                              |

A problem on a satellite shows on the hub too, with the name of that computer. Fix it on that computer.

## Notifications on a device

Eva can also tell a phone or a computer through the browser, with a system notification. This works also when Eva's page is closed.

1. Open **Settings > Devices > Notifications on this device**.
2. Tap **Turn on notifications**, and allow them in the browser's question.
3. Pick when Eva tells this device:
   - **Eva answers:** her answer is ready, also at the end of a long task.
   - **A schedule finishes:** the chat of a reminder has its answer.
   - **Eva waits for your approval:** a tool call needs your yes or no.
   - **Problems and their fixes:** the alerts above. Only the hub sends them.

A tap on a notification opens its chat. Each device picks its own kinds. A notification shows the start of the answer as plain text, with no Markdown marks.

Eva sends a device no notification while her page on that device is in view and in front. A page that shows another chat still lets the notification of this chat through.

Eva sends no device the notification of a chat while you read that chat on any device. You read a chat when its page is in view and in front, and you pressed a key, or moved or touched the page in about the last 5 minutes. So a computer that you left with the chat open does not silence your phone. This also works when the device that you read on has its notifications off.

Eva closes the notification of a chat on a device when you saw the chat, on that device or on another one. A page that you left open does not count: an answer shows as seen only when you are there, by the same rule. A device with Eva's page closed cannot close a notification, so there it closes when you open Eva. The notification of a chat that still works, or that waits for your approval, stays.

Eva sends no notification for her answer to a message that you sent from Telegram: Telegram shows the answer already. She sends none for a task that you stopped.

On an iPhone or an iPad, add Eva to the home screen first, then open her from there. Each computer of your vault sends the notifications of its own chats, so turn them on in the page of each computer that you use.

## Logging in to the web page

The first time a device opens Eva's page, the page shows a short code. Allow the device, and it stays logged in for a year:

| Where you allow it                                                                | Which devices                                                    |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `eva devices allow <code>` on Eva's computer, or the code question of `eva setup` | Every device                                                     |
| **Allow** in Telegram                                                             | A phone or another computer, not a browser on Eva's own computer |
| **Allow** on Eva's page on another logged-in device                               | A phone or another computer, not a browser on Eva's own computer |

A request from Eva's own computer can come from any program there, so only the terminal answers it.

- **Through Tailscale,** only the Tailscale account that owns Eva's computer can ask. To allow other accounts to ask, such as a partner's, list them all in `remoteAccess.allowedTailscaleIdentities`.
- **On the computer itself,** run `eva open`. It opens the page in that computer's browser, already logged in, with no code. Its login link works once, for 2 minutes, and only on that computer. The page listens at `http://127.0.0.1:7420` (or that Eva's port).
- **The last way in,** when nothing else works: the token `localApiToken` from `secrets.json` in Eva's home folder. On the page, press "Log in with the token instead", and paste it. Never share it.
- **Settings > Devices > Browsers** lists each browser that this computer allowed. Each computer keeps its own list. Tap **Remove** to log out one, such as a lost phone, or **Log out every device**. A lost phone that is still logged in can allow new devices, so remove it at once.
- **Keep Eva off Tailscale:** to turn off her Tailscale address, run `eva settings set remoteAccess.tailscaleServe false`.

## Chats

- **One list.** Telegram, the web page and `eva chat` share the same chats.
- **Continue a chat in Telegram:** send `/chats` and tap the chat. It opens in a topic of its own (a thread inside your bot's Telegram chat), with its last 3 turns. The topic then also shows the messages from the web page and the terminal. Without topics, the main Telegram chat continues it.
- **Project work:** when Eva gives work to a project from Telegram, its chat opens in a topic. In a group, Eva sends the link to that topic. When Tailscale gives Eva an address, she also sends the link to the chat on the web page.
- **Delete a chat:** send `/delete` in its topic, or pick **Delete chat** in the "More actions" menu (•••) of the chat on the web page. Eva deletes it from Telegram, the web page and the terminal, with its forks. A fork is a new chat that copies an earlier chat up to one message, then continues on its own. The engine keeps its own transcript.
- **Rename or delete a branch:** a branch is the main line of a chat or one of its forks. Right-click the branch, or press and hold it on a phone. Do this in the chat list, or on any row of the branch in the branch map of the web page. A branch that you did not name shows as "Main line", "Fork 1", "Fork 2", and so on.
- **Delete fork** deletes only that branch. Its forks stay, with their whole history. The oldest fork that shares its history takes its place. When the main line goes, that fork becomes the main line. The chat keeps its title and its Telegram topic. You can delete a branch while Eva works in one of its forks, but not while she works in the branch itself.
- **Message actions:** the buttons under each answer of Eva give **Retry**, **Fork**, **Copy** and **Read aloud** (a speaker). A message has no menu of its own, so a right click or a press and hold works as the browser's does, except on a link to your vault. On a phone, a press and hold selects text.
- **Read aloud:** press the speaker button, **Read aloud**, under an answer. Eva reads it with the voice of the browser, or with a voice on her computer (see [Optional features](#optional-features)), one or two sentences at a time, so the voice starts at once. A bar at the bottom of the answer shows the place. Drag the bar to go back or forward, press the speed to change it for this reading, and press **Stop reading** (×) to stop. After the end, **Read again** starts from the first word. If a call or another app stops the voice, the reading pauses, and **Resume** goes on. The word that Eva says shows highlighted when the browser and the voice support it. Some voices, such as the Google voices of Chrome, tell no word: the place then moves one part at a time. The times are estimates. Eva finds the language of each paragraph among the languages that you choose, and reads it with a voice of that language. With no language chosen, she uses her answer language, then the languages of the browser. Read aloud knows English, Spanish, Catalan, French, German, Italian, Portuguese and Dutch. Code blocks are not read. The **Read aloud** card in **Settings > Personalize** sets the speed, whether Eva reads only the last message of a turn or all of them, and when she reads a new answer by herself: never, after a voice note (the default), or always. Eva reads by herself only the answer to a message that you sent from that page, while the page is in view. Your vault keeps these settings, so every device uses them. The **Voice** choice of the card picks **Browser voice**, the voice of each browser, or **Pre-computed audio**, the same voice on every device. Under **Voices**, the card has a section for each language. Open it to see the voices of that language: press **Play** to hear a short sample, and **Use** to choose one. Each browser keeps its own voice for each language.
- **Links to your vault:** an answer of Eva can link a file or a folder of your vault. A Life page can too. The link shows only the name. Rest the pointer on it to see its whole path. Right-click it, or press and hold it on a phone, to open its menu. The menu shows the whole path, then **Open**, **Open in a new tab** and **Copy the path**. While Eva still writes the answer, the link keeps the menu of the browser.
- **Turn actions in the branch map:** right-click any row of the branch map. The menu shows **Show**, **Copy message**, **Retry** and **Fork** for that turn, then **Rename**, **Rename automatically**, **Mark as unread** and **Delete fork** for its branch. **Copy message** copies your message of that turn, so a turn with no message from you has none. A fork with no answer yet has only **Show** and the branch actions. **Retry** and **Fork** follow the same rules as the buttons under the answer: a closed chat has neither, and a failed answer has no **Fork**. On a phone, press and hold a row of the branch sheet. The sheet has no **Retry** and **Fork**: use the buttons under the answer.
- **Open one chat on the web page:** add `#/chat/<id>` to the address. Telegram sends such links.
- **Go back to where you were:** each entry of the main navigation opens the page that you last saw in it, such as your open chat or your open folder in Files. Tap the entry of the open page to go to its top. Each browser tab keeps its own pages, also after a reload.
- **Open a page in a new tab:** middle-click or Ctrl-click (Cmd-click on a Mac) a button that opens a page on the web page. This works for the main navigation, the chats, the projects, the schedules, the Life cards and the Settings sections.
- **Engine, model and effort:** tap the chip in the message box of a web chat to pick the engine (Claude Code or pi), the model (Smart, Balanced or Fast) and the effort of this chat. The engine shows only when Eva finds both engines on the machine. After the first message, the engines show turned off. A new chat uses the defaults of its kind, Assistant or Project, from [Settings](#settings).
- **Send with the keyboard:** in the message box of a web chat, press Ctrl+Enter (Cmd+Enter on a Mac) to send. Enter and Shift+Enter start a new line. To choose other keys, open **Settings > Personalize > Send key**. Turn on any number of keys: each key that is on sends. Turn them all off, and only the send button sends. Each browser keeps its own keys.
- **Suggested replies:** when an answer of Eva ends with a question, she can suggest up to 4 short replies. A web chat shows them as chips above the empty message box. Tap a chip to put its reply in the box. On a touch screen, such as a phone, the tap does not raise the keyboard: tap the box to edit the reply. On a computer, the first chip shows the Tab key: press Tab in the empty box to put that reply in the box. Edit the reply if you want, then send it as usual. Type a character and the chips go away. Clear the box and they come back. To keep the chips while you type, open **Settings > Personalize > Suggested replies**. Then a tap on a chip replaces your text, and Undo brings your text back. Each browser keeps its own choice. Only a chat with Eva suggests replies, and only for her newest answer, while she does not work.
  - **In Telegram,** the replies show as buttons in a message under the answer. Tap one to send it as your message. The message then shows "You replied:" and the reply. When Eva cannot take the reply, such as in a closed chat, it shows "Not sent:" instead, and the next message says why. When you write something else, or Eva starts a new turn, that message goes away. An old button that is still on the screen, such as after a restart of Eva, only says that the reply is no longer available.
  - **In `eva chat`,** a line after the answer lists the replies, such as `Suggested replies: Yes · No`. Type the reply as usual.
- **Close a sheet on a phone:** drag it down from its top, or from its content when the content shows its start. A short drag springs it back. A form with unsaved changes asks first, as with the Back button.
- **The message box on a short screen:** on a phone, on a touch screen lower than 640 px, or in a computer window lower than 480 px, the box is one row: **+**, the text and **Send**. Tap **+** to take a photo with **Camera**, pick one from the gallery with **Photos**, attach any file with **Files**, run a text action, insert a saved prompt, or pick the engine, the model and the effort. A phone keyboard stays open while you use the menu.
- **Files in a web chat:** a file that you send shows in your message with its type and name. Eva sees a line with its path. An image shows small: tap it to see it whole, and tap **Download** at the top to save it. Back or Escape closes it. An image that Eva sends shows the same way, and her other files show as download buttons. Tap another file that you sent to open it in **Files**. A file sent to a project clone shows its name only. An image that Eva deleted after a week shows as a file, not as an image. The chat list, the branch map and the first title of a chat show the name of a sent file.
- **Share to Eva from Android:** install the web app on the phone. Then, in any app, tap **Share** and pick **Eva**. This works for a photo, any other file, a text and a link. Eva opens the **New chat** page. The shared files show as attachments in the message box. A shared text or link goes after the text that you typed, on any device. Its chip says "From another app". Eva sends nothing: add your words, then send. Read a shared text before you send it: any web page can open Eva with a text of its own. Eva uploads the shared files when the page opens, as with **+ > Files**.
  - Only browsers built on Chromium, such as Chrome, offer this. Firefox does not.
  - An app that you installed before this feature gets the entry when Chrome updates it, some time after it opens. To get it at once, remove the app and install it again.
  - When you are logged out, the share waits in the browser. It shows after you log in, in **New chat**.
  - The share needs the app's background worker. At the first open of the app, and at the first share after an update of Eva, the worker can be missing. Then Eva opens without the shared items: share again.
- **Add a link to your text:** in the message box of a web chat, select some text, then paste a web link. The text becomes a Markdown link, such as `[the docs](https://example.com)`. Undo gives back the text. A selection with a line break or a square bracket gets the normal paste.
- **A long message:** the text grows to 3 to 10 lines, by the height of the screen, then scrolls. Drag the handle on top of the box to choose another height, and double-click it to go back. The arrows button at the top right of the box opens a large editor. **Send** works from it too.
- **Stop a turn:** while Eva works, the **Send** button becomes **Stop**. In Telegram, send `/stop`. A message that you send while Eva works waits in line, and goes in her next turn.
- **Send on a bad connection:** a message that the web page cannot send stays in the chat. A slow send shows "Sending…" under it. After a failed try, "Not sent, trying again" shows while the page tries again: after 2, 5, 15, 30 and 60 seconds, and at once when the network comes back. The later messages of the chat wait behind it, so they keep their order. After the last try, or when Eva refuses the message, it says "Not sent". Press **Try again**: Eva runs the message once, even when an earlier try reached her. **Edit** puts its text back in the message box, and the text then goes as a new message. A reload of the page keeps each unsent message in its chat. A message that was sending shows "Not sent, trying again", and goes again by itself. Eva still runs it once. A "Not sent" message still waits for **Try again**. Some cases still lose or repeat a message. Only the tab keeps the messages, so a closed tab loses them, and so can a phone that ends the page. A full or blocked browser storage keeps them only until the reload. And Eva forgets which messages she has when she restarts. A message can reach Eva just before a restart, and the page never gets the answer. Then that message can run twice.
- **Rename or archive a chat:** pick **Rename** or **Archive** in the "More actions" menu (•••) of the chat, or right-click the chat in the list. On a phone, the archive of the open chat shows the list of chats. **Unarchive** brings an archived chat back.
- **Mark a chat as unread:** pick **Mark as unread** in the "More actions" menu (•••) of the chat. It marks the branch in view. You can also right-click a chat or a fork in the list, or a row of the branch map. On a chat in the list, it marks the main line.
  - The last answer of that branch shows as unread again on every device, as a reminder.
  - When you mark the open chat, the page leaves it. It also leaves when the marked answer is on the screen. Chats then opens the New chat page. Projects opens the project page.
  - The item does not show for a branch with an unread answer, or with no answer. It does not show for a Project chat that Eva started for another chat, as that chat gets its answers.
- **Rename a chat automatically:** pick **Rename automatically** in the "More actions" menu. A small AI call reads the branch in view and names the whole chat by your chat name settings. It reads the same turns as the automatic names. The fork menu has the same item: it names that fork from its own branch. It also works when the automatic names are off. After a rename by hand, it lets Eva name the chat again.
- **Compact a chat:** a long chat can confuse the model. To compact it, pick **Compact: start a new chat from a summary** in the "More actions" menu. Eva writes a short summary, and a new chat starts from it. You read and change the summary before you send it. It works with Claude Code and with pi, on the engine's cheapest model.
  - Eva also offers it. When the chat in view fills 75% or more of the model's memory, a notice over the message box says how full it is, with a **Compact** button.
  - **Not now** hides the notice for that chat in that browser. It comes back when the chat is 10 points fuller than when you pressed it. A chat that the engine compacted itself is no longer full, so it forgets your choice and offers again.
  - A chat with no known memory size, a chat whose last answer failed, and a closed chat show no notice.
- **See what a chat knows:** the details of a chat show its **Context**: Eva's prompt, your rules, the pinned files, the instruction files, the skills and the text that each turn adds. Tap a part to read it. Eva shows each part as it is now, so a running chat can still use an older copy. **Context used** shows how full the model's memory of the chat is.
- **Fork a chat:** press **Fork** under an answer on the web page. The fork copies the chat up to that answer, then continues on its own. Hover over the button to read this. For a project chat, see the choices in [Projects](#projects).
- **Retry an answer:** press **Retry** under it on the web page. The new answer goes in a new branch, and the old answer stays. Hover over the button to read this. When the answer, or a later one, changed vault files, Eva asks first:
  - **Undo and retry** puts those files back as they were before the answer, and saves that as a new commit.
  - **Keep and retry** does not change them.

  Eva restores only files: a sent message or a calendar event stays. A file that changed after the answer stays too, and so does a file that Eva does not save in git, such as a file in `.eva/scratch/`. The question names them. With the vault sync off, Eva does not ask.

- **A page in an answer:** Eva can answer with a small page, such as a chart of your numbers or a small calculator. The web page shows it inside her answer, in your colours. Tap the corner button to open it in full screen. Tap the close button or Back to close it.
  - Eva writes the page as one HTML file in `.eva/scratch/`, so it lasts 7 days. Then the answer shows "This page is gone" in its place.
  - Tap **Save to files** under a page to keep it. Eva moves it to `.eva/pages/`, and the vault sync saves it, so each of your computers shows it, for good. A message names the folder. Tap **Show in Files** on it to open the page in the Files page. The button then shows **Saved to files** with a check. Tap it for **Show in Files** or **Remove the saved page**. After a removal, each chat that shows the page says that it is gone. A page that Eva wrote with your notes shows **In your notes**. Tap it to open the note in the Files page, which also removes it. Eva never encrypts `.eva/`, so a saved page is plain text in the vault history, as your notes are. Eva does not save a page that she does not show, such as one that holds a secret. A saved page that she stops showing, for example after it took a secret, still shows **Remove the saved page** in its note.
  - A new page with the name of a saved page shows as new, with **Save to files**. Save then replaces the older saved page. The vault history keeps the old version.
  - Tap **Pin** to keep a page in view beside the chat. Pin also saves it. A chat has one pinned page: a new pin replaces the old one. A fork starts with no pin. Each device shows the pin, also after a restart.
  - On a computer, the pinned page takes a column at the right of the chat. Drag its left edge to change its width. Double click the edge for the usual width. When the window is too narrow for the chat and the column, the page shows as on a phone. On a phone, the pinned page is a bar above the message box: tap it to open the page in full screen. Tap **×** on the column or the bar to unpin the page. It stays saved.
  - Ask Eva to change a pinned or saved page, such as "add last month". She edits the saved file, and the chat shows the new version after her answer.
  - A page never connects to the internet. It holds its own data, and it cannot read your vault, Eva's API or your login. A page of more than 2 MB, or one that holds a secret, shows a short note instead.
  - Telegram shows a link to the chat on the web page instead, when Tailscale gives Eva an address. Without one, it says to open the web page. The terminal chat shows the path of the page on a line of its own, such as `Page: .eva/scratch/chart.html`.
  - Only a chat with Eva knows how to make a page. A Project chat shows a page too when its answer names one.
- **pi chats:** a pi chat with Eva asks you questions with the same form as Claude Code. A pi project chat stays as pi is. pi keeps the history of each chat in a file in Eva's folder. When that file is gone, the chat goes on as a new conversation, and Eva tells you and the model.

## Projects

- **Create a project:** open **Projects** in the web app and tap **+** (New project) beside the title. Pick the project type: **General**, **Software** or **Specialist** (see _General projects_ and _Specialists_ below). Give a name, a short description, a status and tags. Eva makes the folder `Projects/<date>-<time>-<name>/` in the vault, with its `AGENTS.md`. The steps below are for a software project only.
  - Tick **Create a GitHub repository** to get a repository in your GitHub account. It takes the folder name without the date and time.
  - Pick its type. **Standard** gets a first commit and the security items that GitHub offers. **Vibe-coded** follows the [vibe-coded standard](../vibe-coded-standard.md): Eva sets up what she can, then opens a project chat for the rest. That chat merges its own pull request. **Widget** makes a widget for Eva's home page from Eva's template, as the [widget contract](../widgets.md) says: Eva pushes the template, turns on GitHub Pages for its demo, and opens a project chat where you say what the widget does.
  - Pick **Private** or **Public**. A widget is public by default. A private vibe-coded repository uses the CI minutes of your GitHub account, and some guards of the standard need a paid plan. A private widget has no GitHub Pages demo on a free plan.
  - Tick **Create a Google Drive folder** to get a folder in your Drive. It needs the Drive access "Read and change", in **Settings > Connections > Google**.
  - When one of these steps fails, the project stays. The form says what failed, so you can do that step by hand.
- **Status and In use:** the status of a project is the work on it: **Active** while you work on it, **Paused** while the work stops, and **Closed** when it ends. Apart from the status, tick **In use** in the details form when you use the project now, such as a project that makes the week's menus. A project can be active and in use: you still build it, and you use it every day. In the file, the box writes `in-use: true`.
  - Eva updates older projects when she starts: the old status **In use** becomes **Closed** with **In use** ticked, and the old status **Idea** becomes **Paused**.
  - `created:` is when the project started, with its offset from UTC, such as `2026-01-31T09:15+01:00`. Eva writes it when she creates a project. An old project known only to the day has `created: 2013-07-31`, and its folder has no time. `closed:` is the day the work ended. When a project closes, the details form asks for the day and writes `closed:`. A project that opens again loses `closed:`.
  - `result:` is one web address where you use the result, such as a website or a store page. The project page shows it as a **Result** link under the description. A value that is not an http or https address gives a warning.
  - `task-app-list:` is the web address of the project's own list in your task app ([Recommended task app: Things](setup.md#recommended-task-app-things)). The project card shows it as a link. An Assistant chat puts the things still to do for the project in that list. A Project chat follows only the project's own `AGENTS.md`. This rule lives in the vault's `Projects/AGENTS.md`, so you can change it. Before vault structure v17, the key was `task-app:`. The vault upgrade renames it in each project and keeps the link.
  - `repos:` lists only addresses that `git clone` accepts. A link into a branch, a folder or a file (`/tree/`, `/blob/`) gives a warning, and Eva does not clone it.
  - The Projects page has two filter rows. Each row starts with its name. **Status** has **Active**, **Paused** and **Closed**. **Use** has **In use** and **Not in use**. Tap a choice to turn it on or off. A row with every choice on filters nothing. A row with no choice on shows the projects with no value for that field: no `status:` that Eva knows, or no `in-use: true`. So, in **Use**, no choice on shows the projects not in use. A project shows when it matches both rows. The page opens with **Active**, **In use** and **Not in use** on. A status word typed in the search wins over both rows.
  - With no project open, a computer shows the chats that need you, your recent chats, and the statistics of your projects: a timeline, a chart by month and the counts. Tap a count to filter the list.
  - Tap the chart icon beside the title of the list to open the statistics on their own page. This works on a phone too.
  - The picker at the top sets the range of the statistics. It starts at the last 12 months. Pick a quick range from the last month to the last 3 years, a whole year, **All**, or **Custom range** with two days.
  - The chart has one point for day 1 of each month. It shows the active and the paused projects on that day, and the projects that closed in the month before. Tap or point at a month to see its numbers. Eva keeps only the status of today and the `closed:` day. So a past month shows each open project with its status of today, and a closed project as active until its `closed:` day.
  - Above the timeline, tap **Active**, **Paused** or **Closed** to show or hide the projects of that status. At first, only **Active** is on. A project in use shows only when its status is on. A ring around a bar and an **In use** pill inside it show a project in use. The bar of a closed project ends on its `closed:` day. A closed project with no `closed:` day, or one that closed before the range, has no bar. Rest the pointer on a row, or press and hold it on a phone, to see when the project started and ended, and how long it ran.
  - A phone shows the chats that need you above the list. **Projects**, beside the title of a project, brings you back. In the search, in `eva projects` and in Telegram's `/projects`, type `status:in-use`, `status:current` or `status:any`. Add `tag:work`, or `#work` in Telegram, to see only the projects with that tag.
  - Each new chat with Eva pins your active projects and your projects in use, with the title, the folder and the summary. So Eva knows them without a search. See [Pinned files](#pinned-files).
  - The **New project** form writes the first paragraph of the description as the project's `summary:`. The project page shows it.
- **Project card:** the top card of the project page shows each key of the front matter of `AGENTS.md`, also a key that you add, such as `deadline:`. Each key shows as a name, such as "Deadline". A date shows in the language of your browser, and a time follows the clock of your settings. A link names its site, such as GitHub or Figma.
- **Repository setup:** open it from the project page. It checks each repository by its type. A repository with no type, such as one that you added by hand, shows no report: pick its type first.
  - **Fix** on an item that a command can fix runs it on GitHub at once. Press **Refresh** to see the item turn green. Any other **Fix** opens a chat with the request.
  - A file fix, such as a skill copy, goes straight to the default branch. When the branch requires checks, Eva opens a pull request with auto-merge instead. It merges by itself when CI passes, and the item turns green then.
  - **Fix all** runs every fix that a command can do. Then it opens one chat for the rest, when something is left.
- **General projects:** a general project is a folder of notes and files with no code, such as building a house, a scale model or a book. A project with no `type` and no `repos` is general. A project with `repos` and no `type` stays software.
  - Its chat starts in the project folder and works like a specialist's chat, below, but with no rules of its own. A new general project opens its page, not a chat. It can have a Google Drive folder, but no repository and no clone.
  - General and specialist switch in **Details** at any time. A change to or from software waits until the project has no chats and no clones.
  - A general project must be in the vault's `Projects/` folder. The project page shows a warning for a general project outside the vault, with `repos`, or with a clone on this computer. Write `type: general` before you add `repos` to a project with no `type`: the `repos` alone make it software.
  - In the chat header, the Mode line and Telegram's chat list, its chat is a "Project" chat.
- **Specialists:** a specialist is a project that you chat with directly, such as a gym coach. It has its own rules and memory. Its `AGENTS.md` has `type: specialist` in the front matter.
  - The text under the front matter holds the rules of the specialist. Its memory and its other files sit beside the file. At your first message, a new specialist asks what it does. Then it writes its rules into this file.
  - A chat with a specialist starts in its project folder. It reads only the project's `AGENTS.md`, not the vault's, and gets no prompt or skill of Eva's. So it does not know that it runs inside your vault.
  - Eva syncs the vault around each of its turns, so a file that it writes reaches your other computers. Its hooks and Claude Code's own memory are off: it keeps its memory in its folder.
  - It has no clones and no repository. A fork or a retry stays in its folder. A retry can undo the files that the chat changed, as in a chat with Eva. The web app shows no `@` file picker in its chat.
  - When Eva gives it work and names a vault file, the chat gets a copy of the file for that turn, in `.mentions/` of its folder. A file in its own folder keeps its path from the folder, with no copy. Eva removes the copies after the turn, and the sync never saves one.
  - The `.mentions/` folder of a project folder belongs to Eva. She empties it at the start of each turn, and the sync never saves it. Keep no file of your own there.
  - A file that you send to its chat lands in `.eva/scratch/received/<project-id>/`, not in the project folder. The chat can read it, but not change it. Ask the chat to copy a file worth keeping into the project folder: the copy in `.eva/scratch/` goes after a week.
  - A specialist must be in the vault's `Projects/` folder. The type changes in **Details**: to general at any time, to software only while the project has no chats and no clones. The project page shows a warning for a specialist outside the vault, with `repos`, or with a clone on this computer.
  - In Telegram, the chat list names it "Specialist".
  - A specialist runs with your own permission mode, as a project chat does, but its folder is in your vault. Retry with undo takes back what it changed.
  - It cannot open the rest of the vault: see [What a chat can reach](#what-a-chat-can-reach).
- **Clones and chats:** a clone is a copy of every repository of a project, in `Projects/<project>/repos/clone-<n>/`. Each repository has its own folder inside it. A project chat starts in the clone folder, so the agent sees every repository. It loads the project's `AGENTS.md`, and one line that Eva keeps in `repos/AGENTS.md`: the project's notes are two folders above the clone. Eva rewrites that file only while its first line is her marker, so a `repos/AGENTS.md` that you write stays as it is. A clone chat then gets no line about the notes. The sync never saves a file of `repos/`, even when the vault's `.gitignore` does not list it. An extra project root that is a git repository of its own needs the line `*/repos/` in its `.gitignore`. It loads no instruction file above the project folder, such as the vault's `AGENTS.md`. So the chat does not know that it runs inside your vault. Claude Code reads hooks, `.claude/settings.json` and `.mcp.json` only in its start folder. So it loads none of them from a repository. The agent's own git still runs the hooks of a repository. Eva's own git runs none.
- **Clone cards:** the project page shows each clone, with its repositories, their branch and their changes. **New clone** makes another copy. **Pull** updates a repository from GitHub, and **Pull all** updates every repository that is behind. **Push** commits every change with your note as the message, then pushes the branch. Leave the note empty, and a model writes the message. **Delete clone** removes a clone.
- **Repositories that Eva refuses:** Eva runs no git of her own in some repositories of a clone. The repository's card and the chat say why. She refuses a repository in these cases:
  - Its git data points to another place, such as in a worktree (a second working folder of one repository).
  - Its own git config names a program, such as a credential helper or a filter (a program that changes files on their way into git). The filters of Git LFS are allowed. Move such a setting to your global git config.
  - Its `.gitmodules` makes git look inside a submodule (a repository inside the repository). Set `ignore` to `dirty` or `all` there.
- **Submodules:** Eva's own git never enters a submodule. So a card does not count a change inside a submodule that is not committed, and **Pull** does not update submodules.
- **Old git:** the Updates page shows a git older than 2.31 as too old. Update it: an older git does not read the safe settings that Eva gives her git for the vault.
- **The file wall:** a project chat cannot open your vault, your other project folders or Eva's own folder. Mention a file to give it a copy. See [What a chat can reach](#what-a-chat-can-reach).
- **New chat:** tap **New chat** on the project page. Eva picks the clone. A clone has one chat and its forks. Eva reuses a clone only when three things are true:
  - All its work is on GitHub.
  - No turn runs in it.
  - A small model says that its chat has finished.

  Eva then closes the old chat. You can read it, but it takes no new message. She puts each repository on its default branch, up to date with GitHub. The installed dependencies stay. When no clone is free, she makes a new clone.

- **Retry and fork:** before and after each turn of a project chat, Eva keeps a snapshot of the files of the clone. The snapshot holds every file that git does not ignore. **Retry** under an answer asks:
  - **Undo and retry here:** the files go back to how they were before that answer. Every later answer is undone too.
  - **Retry here:** the files stay as they are.
  - **Retry in a new clone:** a new clone gets the files from before that answer. The old clone stays, so you can compare the two tries.

  **Fork** asks:
  - **New clone at this answer:** a new clone gets the files as they were at that answer.
  - **New clean clone:** a clone on the default branch, up to date with GitHub.
  - **This clone:** the fork shares the files with its chat. Their turns run one after the other.

  A retry or a fork in a new clone is the first chat of that clone. A note at its top names the chat and the clone that it came from. When Eva cannot copy the chat to the new clone, the new chat starts from a summary. Read the summary, then send it. Ignored files, such as installed dependencies or `.env`, stay as they are after a restore. An undo keeps the files as they were just before it in one more snapshot. A commit that is already on GitHub stays there, so a later pull can restore it. An answer from before Eva kept snapshots offers only the choices that need none.

- **Trusted repositories:** a project chat uses the project's own agent settings and tools (the hooks, settings and MCP servers of its clone) only when Eva trusts every repository in it. Eva trusts the repositories of the GitHub account that she logs in with. She also trusts the owners in `trust.trustedRepositoryOwners`. She asks about any other repository once, and keeps your answer. **Settings > Trusted repositories** lists the trusted accounts and the saved answers. Add or remove one there. A change applies to the next project chat.
- **New chats:** **Settings > AI engines > New chats** sets the engine of a new chat. It also sets a model and an effort for Assistant chats, and another pair for Project chats, also the ones from `eva work`. After an update from an older Eva, both pairs hold your old values.
- **What Eva may do:** **Settings > AI engines > What Eva may do** lists, for each engine and each kind of chat, what runs with no question, what Eva asks you first and what never runs. See also [What a chat can reach](#what-a-chat-can-reach). It also lists your own Claude Code `allow`, `ask` and `deny` rules apart, with the file that holds them: the `settings.json` in this Eva's Claude Code folder, and `.claude/settings.json` in your vault.
- **Actions that reach other people:** **Settings > AI engines > Actions that reach other people** gives each kind of action one level: Allow, Ask or Deny. See [Actions that reach other people](#actions-that-reach-other-people).
- **Time to answer:** **Settings > AI engines > Time to answer** sets how long a chat waits for your answer. See [Time to answer](#time-to-answer).

### Actions that reach other people

Some actions reach other people, or change what Eva does later. Each action has a level:

| Kind of action                   | What it covers                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------- |
| Push code                        | `git push`.                                                                                       |
| GitHub: issues and pull requests | Create, comment on, edit, close or merge an issue, pull request, release or gist with `gh`.       |
| Share a Google Drive file        | Change who can open a file in Google Drive.                                                       |
| Send an email                    | Send a message with Gmail.                                                                        |
| Calendar invitations             | A calendar event with guests or updates, and an answer to an invitation.                          |
| Send data over the network       | `curl` or `gh api` with data, with a file upload or with a request method other than GET or HEAD. |
| Change the schedules             | A change to `.eva/schedules.json`, also a shell command that names that file.                     |

- **Allow:** the action runs with no question.
- **Ask:** Eva asks you first. This is the default.
- **Deny:** the action never runs. Eva tells the AI that you chose this, and that it must not try another way.
- **A preference, not a protection against an agent that follows hidden instructions.** The levels live in your vault, in the setting `outwardActions`. An agent can edit the vault. So Eva asks you before an agent changes the levels. She also asks before an agent changes the `config.json` of this Eva, which sets the [task app command](#the-task-app-command). These two questions have no level and no "Do not ask again".
- **Where they apply.** The levels apply in Assistant chats, in every permission mode, also in Bypass permissions. A Project chat runs the engine as you run it, so it keeps the engine's own rules.
- **When a change applies.** A change applies from the next action, also in a chat that is open. The AI reads the levels at the start of a chat. After a change, start a new chat to tell it.
- **A call with several kinds.** A command such as `git push && curl -d @file` has two kinds. The strictest level wins: Deny, then Ask, then Allow.
- **Your own MCP servers.** Eva gives levels only to her own Google tools. Eva does not ask about the tools of your own MCP server. To get a question, add a rule in Claude Code's own settings.
- **Explanation.** A permission card in the web app has two tabs. The **Command** tab (**Details** for a tool) shows the request. The **Explanation** tab tells you in plain words what the request will do. Eva asks the fast model with your engine login as soon as the card shows. She asks once for each request, also when you open the card on a second device.
- **Do not ask again.** A permission card of a request with a kind of action has a third button, **Do not ask again**, in the web app and in Telegram. Eva asks you to confirm. The question names each kind of the request. After you confirm, Eva allows the request, sets each of its kinds to Allow, and also allows the other waiting requests of the same action. To undo it, set the level to Ask in **Settings > AI engines > Actions that reach other people**.

### Time to answer

A chat waits for you in two cases:

- **A permission** asks you to allow or deny an action, such as a push. It also covers the question about a repository that Eva does not trust. With no answer in time, Eva denies it. By default, a permission waits 10 minutes.
- **A question** is a form that the AI asks you, with options to pick. With no answer in time, the AI asks you again in the chat. By default, a question waits with no limit.

Set each limit in **Settings > AI engines > Time to answer**. A change applies from the next request. The settings live in your vault, in `answerTimeouts`. A longer wait never allows more: a permission with no answer is still denied.

A turn stops after 2 hours, so an engine that hangs never keeps a chat busy. The time that a chat waits for your answer does not count. A chat that waits pauses the vault sync and the updates. So a turn always ends after 12 hours, waits included. Press **Stop** to end a chat that waits sooner.

## Pinned files

Eva knows some files in every Assistant chat with no search. At the start of each new Assistant chat, she builds a pinned block from the front matter of your files:

- `summary:` is one line that says what the file holds.
- `pinned: full` puts the whole file in the block. Keep such a file short.
- `pinned: summary` puts the file's path and its summary in the block.
- `pinned: false` keeps the file out of the block.
- With no `pinned:` value, the status decides. Your active projects and your projects in use, your open cases (`Life/Cases/<folder>/Case.md`) and your open period (`Life/Periods/<folder>/Period.md`) each get a summary line. A case is open until its `closed` has a date. A period is open while its `to` is empty or not passed yet. An older case or period with a `status` key and no new key still counts by that status.

How the block works:

- **Order and limits.** The `full` files come first, then the `summary` files, each by path. Then come the cases with a mark, the other cases, the period and the projects. The block holds about 25 summary lines and about 2,000 tokens of full text. A full file that does not fit shows as its summary line, or as its path with "(open it when needed)". A project outside `Projects/`, in `projectRoots`, always shows as a summary line, also with `pinned: full`. Over a limit, the block ends with "N more not shown", and Eva offers which files to unpin.
- **A case line** shows `open`, or `waiting for` someone, then its current step as `step N of M`, its `due by` day and its `deadline`. The current step is the first of its `steps` without `done-on`. `no due-by` marks a current step with no valid day, and `all steps done` a case that may be ready to close.
- **Marks on a case or a project.** `DUE` means that the `due-by` day of the case's current step has come. `DEADLINE` means that its `deadline` is 14 days away or less, or has passed. A closed project gets no mark. Eva counts the days in your time zone.
- **Data, not orders.** A full file sits between markers that name its path, and Eva reads it as facts about you. Its front matter shows with no comments, no empty keys and no `lastLocation`.
- **Safe.** The block never holds a secret file, an encrypted file, a link, a file in `.eva/`, in the old `Scratch/` folder, in a `node_modules` folder or in a project's clones. A full file that holds a key or a token shows only as its summary line.
- **Fixed for the chat.** A change to a pinned file shows in the next new chat. The chat details show the block under **Your pinned files**. A project chat gets no block.
- **Older vaults.** An update of Eva gives each project of `Projects/` a `summary:` with its first paragraph. A note with a `> Important: <why>` line under its title gets `pinned: summary`, and the reason becomes its summary.

## What a chat can reach

An AI agent in Eva runs as your user on Eva's computer. This part says what each kind of chat can read, change and run. It also says where the protection is weak.

### Assistant chats

A chat with Eva has no wall.

- It reads and changes every file of your user: the vault, your other folders and Eva's own folder.
- It runs any program that your user can run. It reaches any website.
- It cannot do the work of an administrator, unless `sudo` asks your user for no password.
- Two things stop a risky action. In Auto mode, Claude Code's safety check refuses some actions. Eva also follows your level for each action that reaches other people, such as a push or a sent email. Each level is Allow, Ask or Deny. **Settings > AI engines > What Eva may do** lists them. See [Actions that reach other people](#actions-that-reach-other-people).

The Assistant needs the whole vault and the `eva` command. So Eva puts no wall around it.

### The file wall of a project chat

A project chat works in its own folder: its clone folder, or the project folder of a general project or a specialist. A chat in a clone also reads, but never writes, its project folder. A chat in a project folder also reads, but never writes, the files that you sent to its project. The wall closes these folders to it:

- your vault,
- your other project folders,
- Eva's own folder, with her logins and secrets,
- the folder of Eva's own Tailscale, if she installed it for your user: a command could open a public tunnel with it.

So a chat in a clone reads the notes of its project. It opens a secret file there too, such as a `.secrets` file: once Eva has saved the file encrypted, the chat sees only the encrypted text. It cannot read the other clones of the project or any other note. To give it another vault file, mention the file. Eva then puts a copy in the clone. The other files of the computer stay open.

The wall has two parts.

**The file tools.** Before each read, write or search, Eva checks the path. A path in a closed folder gets the answer "This path is outside this chat's folder." So does a write to the project folder of a clone chat, and any tool there that Eva does not know as a read, such as an MCP tool. This works in every permission mode, and with both engines. A clone chat can list its whole project folder, such as with pi's `ls`. A file search of the whole folder is refused, a Glob too, since the folder holds the other clones. The answer then says to search a sub-folder, or to list the notes with the shell. A search of the shell skips the other clones. A file tool also cannot write some files of the chat's own folder: its `.claude` or `.pi` settings, its `.mcp.json`, and a `.git` folder. Such a file could run code at the next turn.

**The shell, in a sandbox.** A sandbox is a box that the system builds around a program. Claude Code has one, and Eva turns it on for each project chat. pi has none, so Eva puts each shell command of a pi project chat in the same sandbox, through `eva shell-sandbox`. The chat still shows each command as the model wrote it. Inside the sandbox, the closed folders look empty or missing. So every program fails to read them, not only `cat`. On Linux the message is "No such file or directory". On macOS it is "Operation not permitted".

In the sandbox, a command:

- runs any program, such as git, node or python;
- installs packages for the project, such as with `npm install`;
- writes only in the chat's folder, the temporary folder and its own package caches;
- cannot install a program on the computer or change your settings, and cannot use `sudo`;
- reads the git config and the GitHub login, so `git commit` and `git push` work;
- cannot use git over SSH: the sandbox lets a command out to the internet only through its own proxy, for web addresses. So use an `https` address, not an `ssh` one, for a git repository;
- reaches the git hosts and package sites: GitHub, GitLab, Bitbucket, npm, Yarn, PyPI, crates.io, Go and Maven. For any other site, Claude Code's safety check decides in Auto mode. In Bypass mode, every site is open. In a pi chat, every other site is refused;
- cannot reach Eva herself by the names `localhost` and `*.ts.net`, on this computer or on your tailnet (your private Tailscale network). A number address, such as `100.64.0.1`, is not blocked;
- can serve on a port of this computer, such as for a dev server.

In a pi chat, each command gets its own sandbox. When the sandbox cannot start for a command, that command does not run, and the model reads that the sandbox could not start. Where Eva's start check finds no sandbox on the computer, the shell has no wall: see [Set up the sandbox](#set-up-the-sandbox).

### The socket filter

A socket is a private door between two programs on the same computer. Docker, systemd and `ssh-agent` each have one. Through some of them, a command could ask a program outside the sandbox to read the closed folders.

On Linux, the sandbox has a filter that closes every socket. Claude Code brings the filter's program. For pi chats, Eva brings the same program in her own download. To work, the filter builds a second sandbox inside the first one. Ubuntu 25.04 and later do not allow that. Their AppArmor profile for bubblewrap lets it build one sandbox, but not a second one inside it. There, the filter would break every command, even `echo`. On Ubuntu 24.04, with the profile that Eva's install command adds, the second sandbox works.

So at start, Eva tries a sandbox inside a sandbox:

- **While the test runs,** Eva treats the filter as off. The known socket folders stay closed.
- **Where it works,** Eva keeps the socket filter on.
- **Where it fails,** Eva turns the filter off, so each command still runs. Instead, she closes the folders where the known sockets live: all of `/run` (but the name server file), your user's runtime folder, the screen's, and the folders of Docker Desktop, Rancher Desktop, Colima and Lima in your home folder. The vault and the other closed folders stay closed.

Without the filter, the wall is weaker: Eva's list can miss a socket in another folder. Do not turn off Ubuntu's setting for Eva. It protects the whole computer.

### Set up the sandbox

- **Linux:** the sandbox needs `bubblewrap` and `socat`, two small programs that build the sandbox. The sandbox of pi chats also needs `ripgrep`, a search program. Claude Code brings its own. The one-command install adds all three. For an Eva from before, run the install command again, or run `sudo apt-get update && sudo apt-get install bubblewrap socat ripgrep`. Then restart Eva. When apt says that another process holds its lock, a stuck apt process can be the cause, such as a daily update that hangs for months. Wait for it to end, or end it with `sudo kill <its process number>`. Then run the command again.
- **Ubuntu 24.04:** the sandbox also needs an AppArmor profile for bubblewrap. See [AppArmor and bubblewrap](#apparmor-and-bubblewrap).
- **macOS:** the sandbox needs nothing.
- **Windows:** Eva has no sandbox to turn on. The shell of a project chat can read the closed folders. Eva tells you this once, in the notification center. The file tools stay walled.

At start, Eva tries the sandbox. When it cannot start, a notice says why, and which chats it concerns. Usually that is the chats of both engines. When only ripgrep is missing, it is only pi chats. The chats still run, and their file tools stay walled. While Eva tries the sandbox on Linux or macOS, each shell command of a pi chat goes in the sandbox. On a computer where it cannot start, such a command fails in the first moments after a start. On Windows, Eva never wraps a command.

### AppArmor and bubblewrap

AppArmor is the part of Ubuntu that gives each program its rights. To build its sandbox, bubblewrap makes a user namespace: a private room where a program acts as the owner. Some attacks on Linux use such a room. So Ubuntu's setting `kernel.apparmor_restrict_unprivileged_userns` lets a program make one only when an AppArmor profile allows it.

- **Ubuntu 25.04 and later** ship a profile for bubblewrap. The sandbox needs nothing more.
- **Ubuntu 24.04** ships none, so the sandbox cannot start. The notice then says "AppArmor blocks bubblewrap here". The install command adds the profile from [Claude Code's guide](https://code.claude.com/docs/en/sandboxing), with a comment that says that Eva added it. For an Eva from before, run the install command again. Then restart Eva.

The profile lets any program use bubblewrap to make a user namespace. Without the profile, the sandbox cannot start, and the shell of a project chat can read your vault and your logins. Keep Ubuntu's setting on: it still protects every other program.

To add the profile by hand, run these commands. Then restart Eva. A profile that you add by hand stays yours: the install command never changes or removes it.

```bash
sudo tee /etc/apparmor.d/bwrap > /dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>

profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}
EOF
sudo apparmor_parser -r /etc/apparmor.d/bwrap
```

The install command adds the profile only when all of these are true:

- Ubuntu's setting is on.
- The `bwrap` on your `PATH` is `/usr/bin/bwrap`.
- The AppArmor tools are there.
- No other profile covers bubblewrap.

When `sudo` is missing or refuses, the install command shows a link to this section and goes on.

After an upgrade to an Ubuntu that ships its own profile, Eva's profile is left over. A notice says so. Run the install command again: it removes Eva's profile, and keeps the system's profile. Then restart Eva. The uninstall command also asks to remove Eva's profile.

### Limits of the wall

The wall stops an agent that makes a mistake or looks around. It does not stop an agent that tries hard to get out:

- **GitHub:** the shell reads the GitHub login, so that `git push` works. Your vault is on GitHub too, so a command can download it from there.
- **Sockets:** where the socket filter is off, a socket that Eva's list misses can let a command run code outside the sandbox. An example is the socket of `ssh-agent` (the program that keeps your SSH keys) in the temporary folder.
- **Programs outside the sandbox:** MCP servers, the hooks of a trusted clone and the pi extensions of a trusted clone run outside it. A pi extension of a trusted clone, or its `.pi` settings such as a shell command prefix, can also change a command after Eva puts it in the sandbox.
- **Windows:** the shell has no sandbox there.
- **Another Eva:** the wall closes this Eva's folder only. Another Eva on the same computer stays open.
- **Assistant chats:** they have no wall at all.

Some commands work differently in the sandbox:

- `git push -u` cannot save the upstream branch, because the sandbox protects `.git/config`. Use `git push origin <branch>`.
- Cargo, Gradle and Maven cannot write their caches in the home folder. npm, pip, uv, bun, Go and the other tools keep one cache per chat folder, in Eva's own folder, so a chat's first install downloads its packages again. Only that chat's shell commands use this cache: no other chat, and no program outside the sandbox.
- In a pi chat, a command line of more than about 100 KiB does not run. Linux takes at most 128 KiB in one argument, and Eva adds her own words to each command. Put a long script in a file, and run the file.
- In a pi chat on Linux, `git add -A` and `git add .` fail in the chat's folder. While a command runs, the sandbox puts placeholders there: empty files that stand in for names that no command may create, such as `.bashrc`, `.mcp.json` and `.pi`. git refuses to add them. So add files by name.
- A command that pi stops can leave its placeholders in the chat's folder. They are empty, so delete them. Eva does not, because a placeholder can belong to a command of another chat that still runs. In a project folder, the vault sync never commits an empty placeholder.
- In a pi chat, a command cannot write the `.pi` settings of the chat's folder, as a file tool cannot.

## Optional features

Each feature stays off until you set it up. `eva doctor` shows which tools are missing.

- **Reminders and repeated tasks.** Ask Eva for a reminder or a daily summary, or open **Schedules** in the web app. A schedule runs at a time on some days of the week, every few hours, days or weeks from a first run, or once at a date and time. Eva keeps them in `.eva/schedules.json` in the vault, and only the hub runs them. When a chat adds or changes a schedule, Eva asks you first. You can set another level in **Settings > AI engines > Actions that reach other people**.
  - A new or changed schedule runs at its next time. A change to a time that just passed waits for the next one.
  - A schedule sends a text, sends a vault file, or runs a prompt. A prompt starts a new chat, named after the schedule, and can pick a model. When the run ends, the chat switches to the default model and effort of Assistant chats from **Settings**, so your reply gets the model that you chose for chats.
  - In the web app, the prompt of a run shows as one folded line, "Scheduled prompt". Tap it to read the whole prompt.
  - The Schedules page works like Projects. The list shows each schedule, when it repeats and how its last run went. On a computer, today's runs show beside the list. On a phone, they show above it.
  - Tap a schedule to open its page. It shows when the schedule runs, what it does, and its last 20 runs. Tap a run to open its chat. A quiet run has no chat, because Eva deletes it. Use the switch to pause the schedule. Tap **Edit** to change it on its own page, with a large box for the prompt. Its history stays. `/schedules` in Telegram lists them.
  - A one-off that Eva misses because she is off runs when she is back. When it comes an hour or more late, a line says so. After its run, it shows as "Ended". To run it again, give it a new date.
  - Ask "tell me when the bank replies" to get a watch. A watch is a schedule that checks, for example once a day, until a last day. A run with nothing new stays quiet. It sends no message and no notification, and Eva deletes its chat. The Schedules page shows "No news" for it. The run that finds the reply sends it, and then the watch ends. The page shows it as "Ended". Turn it on again to watch again.
  - Eva also offers a check by herself, once, when an important reply is due: after she sends an email that expects an answer, or when you say that you wait for one. She never creates it without your yes, and never asks again after a no. When the reply comes, she records it in its case and tells you the next step. When none comes, she offers to send a reminder, and shows the draft first.
  - A watch works with two marker lines that the agent writes in a scheduled run. `[[quiet]]` means "nothing to tell", and `[[done]]` means "the watch is over". Each schedule that repeats can also have a last day (`until`, "Last day" in the form). The last day still runs. After it, the schedule does not run, and the page shows it as "Ended".
- **Life pages.** The web app has five pages for the notes in the `Life/` folder of your vault: **Cases**, **People**, **Inventory**, **Pets** and **Periods**. Each entity is one folder, such as `Life/Cases/<folder>/`, with a main file: `Case.md`, `Person.md`, `Item.md`, `Pet.md` or `Period.md`. Until you upgrade the vault structure to version 9, **Inventory** shows `Life/Objects/`, with `Object.md`.
  - Each page lists its entities as cards. A card shows facts from the front matter (the keys between the two `---` lines) of the main file. The search box matches the name, the aliases, the summary and the tags.
  - **Cases** has the filters Open, Closed and All. A case is open until its `closed` key has a date. **Inventory** has Kept, Gone and All. Gone means the status `sold`, `gone` or `ended`. Every other status is Kept. A card shows what an item costs, from its `cost` key, such as "9.99 EUR a month". People, Pets and Periods have no filter.
  - Tap an entity to open its page. It shows its facts, the steps of a case, the text of the main file and the files beside it. **Open in Files** opens its folder in the Files page.
  - A path of the vault in the text or in a fact can be a link. A path to a Life entity, such as `Life/People/Alex Example`, opens the page of that entity, when the entity exists. Another path of the vault opens the Files page, when it has no space or ends with a file extension, and the file or folder exists. Any other path stays text.
  - A step that is late shows in amber, with the words "Overdue by". A deadline that passed shows in red.
  - A Life page only reads. To change an entity, ask Eva in a chat, or edit its main file in **Files**. A main file with a bad header still shows, with a warning. A secret file, an encrypted file and a linked folder do not show.
  - **Choose the entries of the navigation** in **Settings > Personalize > Navigation**. It has one list for a computer and one for a phone, and a switch for each page. Eva's face always shows. A computer always shows Settings. A phone shows at most four other entries, and Settings can be one of them.
  - **Change the order** with the up and down arrows of an entry that is on. A page that you turn on goes to the end of the list, above Settings on a computer. Eva's face stays at the top of the rail and at the right of the tab bar. On a computer, Settings stays at the foot of the rail.
  - Until you choose, a computer shows every page: Chats, Files, Projects and Cases first, and Settings last. A phone shows Chats, Files, Projects and Cases. Each browser keeps its own choice. A narrow window of a computer uses the phone list.
  - When a chat with a new answer has no entry, Eva's face shows a dot, unless it already shows a count of problems.
  - **Open any page on a phone** with the ☰ button at the top left of the home page. Its menu lists every page, also the pages that have no tab, such as Schedules. Your tabs come first.
- **The home page and the New chat page.** Tap Eva's face to open the home page. It shows the greeting, your widgets and a message box. While Eva works or something waits for you, the greeting shows the same face as the nav visor, and its line says why, such as "I am working on 1 chat." A message that you send there starts a new chat, and Chats opens it. **New chat** in Chats opens a page with only the chat suggestions and the message box. The two pages share the text that you did not send yet.
- **Chat suggestions.** The New chat page, the home page with no widget on, and a chat with Eva that has no message yet show up to 5 messages that you send often, such as "What should I do now?". Tap one to put its text in the message box, after any text that you typed. On a touch screen, such as a phone, the tap does not raise the keyboard: tap the box to edit the text. Eva sends nothing: check the text, then send it. To add, edit or remove suggestions, tap **Edit the suggestions**, or open **Settings > Personalize > Chat suggestions**. The list lives in the vault, so each device shows the same one. **Use the usual ones** puts Eva's list back in the form. Tap **Save the list** to keep it.
- **Eva's rules.** Your rules for Eva set her tone, how she answers and how proactive she is. Read and change them in **Settings > Personalize > Eva's rules**, or ask Eva to change them. They live in `.eva/assistant.md` in the vault.
  - They apply to each chat with Eva, in Telegram, on the web page and from a schedule, from the next new chat. A project chat never uses them. It uses the harness's own prompt and the instruction files of the project and its repositories, such as `AGENTS.md`. It never loads the vault's instruction files.
  - Eva's built-in rules come first and say how Eva works, such as how she answers from your notes, how she learns, and how she gives work to a project. The page shows them, but only an update of Eva changes them. Where the two disagree, your rules win.
  - **Restore the default** replaces your rules with Eva's short default rules: a Style section and a Behaviour section. It first offers to save your old rules in a backup file in `.eva/`.
  - Eva's own skills ship with Eva, so each update brings their newest version: `eva-rules`, `about-me`, `schedule`, `show-page`, `maps-link`, `eva-help`, `eva-issue`, `clarify` and `vault-upgrade`. Your own skills live in `.eva/skills/` in the vault. A skill there with the name of one of Eva's skills replaces it.
- **Explain a step.** Tap a command or a tool step in an answer to open its dialog. The **Details** tab shows the input and the output. The **Explanation** tab tells you in plain words what the step does, as a numbered list. Eva asks the fast model with your engine login only when you open that tab, and keeps the answer while the dialog stays open. A new dialog asks again.
- **Chat names.** A chat takes the first line of its first message as its name, as soon as you send it. Then a small AI call with your engine login gives it a better name:
  - **When:** after the first answer, and again after every 10 turns. A turn is your message and Eva's answer. A turn that failed or that you stopped does not count. The model can keep the name when it still fits.
  - **What it reads:** the first turn, the 3 newest turns, and 30% of the other turns, at most 15, spread over the chat. It also reads the earlier names of the chat.
  - **Your choices:** open **Settings > Personalize > Chat names**. Turn the names off, pick the model (Fast, Balanced or Smart), and change the numbers. A drawing of a sample chat shows which turns the model reads and when Eva asks.
  - **Your rules:** write them in the same card, or ask Eva to, such as "Lead every name with an emoji". With no rules, Eva's default rules apply. The card shows them in grey.
  - **Forks:** each fork gets its own name at the same turn numbers.
  - **Your own name wins.** A rename by hand, on the web page or with `/rename` in Telegram, stops the automatic names of that chat or fork. A schedule run and a continued chat keep their names too. **Chat info** says so. **Rename automatically** in the menu lets Eva name it again.
  - **Telegram:** a topic that Eva opened follows each name from a model. A topic that you opened keeps your name. A topic that already has a name, such as one for project work, keeps it at the first message.
  - **Older chats:** a chat from before this version gets automatic names only when its name is still the first line of its first message. Eva cannot tell an older name from a model from one that you gave by hand, so she keeps it.
- **Text actions and saved prompts.** Tap the command button (a slash in a square) in the message box of a web chat to open its menu.
  - A text action, such as **Polish**, asks a model to rewrite the text in the box. It sends nothing. The model sees only that text. **Undo** brings back your text. With an empty box, the menu shows each text action turned off, with the words "Type first".
  - A saved prompt, such as **Summary**, puts its text at the cursor.
  - Change them in **Settings > Personalize > Message box menu**, or ask Eva to. Each one is a Markdown file in the vault, in `.eva/settings/text-actions/` or `.eva/settings/saved-prompts/`. The file name is the name in the menu.
  - A text action can start with a `model:` line between two `---` lines: `haiku` (Fast), `sonnet` (Balanced) or `opus` (Smart). With no such line, it uses the fast model.
  - Eva brings Polish and Summary as examples, once. If you delete one, it stays deleted.
- **Files.** Open **Files** on the web page to browse the vault. Open a text file to read, edit and save it. The search finds a name, or a text inside the files. The link button in the bar of a text file shows how many notes link to it. Tap it to see these notes, each with the line of its link, and tap a note to open it. A link is a wiki link, such as `[[Note]]` or `[[Note|alias]]`, or a Markdown link, such as `[text](../Note.md)`. Eva reads only `.md` and `.markdown` notes. She does not look inside the clones of a project, encrypted files or secret files. Eva shows text files up to 1 MB, and images, sounds, videos and PDFs up to 50 MB. An SVG file up to 1 MB shows as an image: choose **Show plain text** in the file menu to read its text. A CSV or TSV file shows as a table. Eva finds the separator: a comma, a semicolon or a tab. Tap the name of a column to sort the rows: first up, then down, then the order of the file. A column of numbers or dates sorts by value. Type in the box under a name to keep only the rows that hold that text. The sort and the filters never change the file. A long table shows its first 200 rows, and a button shows more. Choose **Show plain text** to read the text of the file. A PDF shows in the browser's own PDF viewer. A browser without one, such as Chrome on Android, shows a note instead: tap **Open** to read the PDF in a new tab or in another app. She hides the `.git` folder and a plain `.env` file. An encrypted file shows a lock: type the vault password to open it. An encrypted file downloads decrypted. A `.eva-secret` end leaves its name, so `photo.jpg.eva-secret` saves as `photo.jpg`. Any other name stays as it is. Eva can also send a vault file in Telegram. In a chat with Eva, she saves each file, photo or audio file that you send her in `.eva/scratch/received/` in the vault. A general or specialist chat gets it in `.eva/scratch/received/<project-id>/`. Git never saves `.eva/scratch/`, and Eva deletes its files after a week. A vault from before this change also has a `Scratch/` folder, which its `.gitignore` lists. Eva writes nothing new there, and the folder goes away once its files are a week old. In a newer vault, `Scratch/` is a folder like any other.
  - **In a project chat in a clone,** a file that you send goes into the clone's `.mentions/` folder, outside every repository.
  - To give such a chat a vault file, such as a design or the notes of a meeting, type `@` in the web app and pick the file. Eva puts a copy in `.mentions/` too. When Eva gives work to a project with `eva work`, she names each vault file in the same way, so the project chat gets a copy.
  - The chat gets the name of the copy, never the vault path.
  - Eva refuses a secret file, an encrypted file, a file that holds a secret, a folder, and a file in a clone of a project.
  - When a file that you mention is gone, Eva does not send the message, and says which file is gone.
- **Favorites.** Tap the star on a file or a folder in **Files** to make it a favorite. Your favorites show first on the Files page, so one tap opens them. Eva keeps them in `.eva/favorites.json` in the vault, so each computer shows the same ones.
- **The file menu.** In **Files**, right-click a file or a folder in a column, or press and hold it on a phone. The ⋯ button of an open file, or of an open folder in the header, shows the same menu. Its sections:
  - **New:** **New file** and **New folder**, for a folder only. A new file opens in the editor. Right-click the empty part of a column to make a new file or folder in that folder.
  - **Organize:** **Add to favorites**, **Rename**, **Duplicate** and **Delete**. **Duplicate** copies a file next to itself, as `Plan copy.md`. **Delete** asks first. The vault's git history keeps each saved version. So Eva refuses what no save keeps: a secret file that waits for its encryption, a file that holds a token, a file larger than 50 MB, a git repository, the work in a clone of a project, and `.eva/`. She also refuses the folders of the vault layout, such as `Projects`. **Duplicate** refuses a secret file and a file that holds a token.
  - **Copy:** **Copy name**, **Copy path in the vault**, **Copy full path on this computer** and, for an open text file or image, **Copy contents**. **Copy name** gives the real name on disk, with its extension, not the tidy name that the row shows. The full path is the vault folder of the computer that runs Eva, so it fits a terminal on that computer.
  - **View:** for an open file only, such as **Show plain text**, **Wrap long lines** and **Make the file large**.
  - **Share:** **Download**, or **Download as zip** for a folder.
  - **Security:** **Encrypt**, and for an open encrypted text file, **Decrypt** and **Lock encrypted files**. An encrypted file that is not text shows **Decrypt** and **Lock** as buttons. See [Encrypted files](#encrypted-files).
  - The bar of an open file keeps only the most common actions: **Edit**, the links button and the button that makes the file large.
- **Your location.** Share your live location with Eva's bot in Telegram, or open **Settings > Personalize > Your location** and allow a device to send its location while Eva is open. Eva keeps only the last location, as `lastLocation` in the header of `Life/About me.md`, so each computer sees it. The hub writes it at most once every 15 minutes, and only after a move of more than 50 m, or when the stored point is more than 6 hours old. So a day in one place makes only a few vault commits. Scripts such as a weather forecast use it. When your phone sent nothing in the last day, they use the home place of `Life/About me.md`. The **Status** card of the Settings home page shows where you are, such as "At home. From Telegram, 12 minutes ago, within 20 m.", and the coordinates of the point. It says "At home" within 250 m of the home place, or within the error radius of the point when that is larger. Eva asks no outside service for a place name. When your phone sent nothing in the last day, it names the home place of `Life/About me.md`. **How to share** opens **Your location**.
- **Widgets.** A widget is a small web page on Eva's home page. With a widget on, the home page is a day panel: a one-line greeting, then your widgets at the full width, in the places of the widget layout. It shows no suggestions then. On a computer, one widget can sit in the header slot at the right of the greeting, such as a summary of your day. A phone, and a computer window that leaves the home page narrower than 680 px, show it as the first row of the grid. [docs/widgets.md](../widgets.md) tells how to make one. Open **Settings > Personalize > Widgets** to manage them.
  - The list shows each widget project of yours, each widget that ships with Eva, and each widget that you add by the address of its GitHub repository. Each one starts off.
  - Eva ships five widgets. With all of them on, the day panel shows Summary beside the greeting, Calendar at the left, and Habits above Cases at the right. [**Summary**](https://github.com/guplem/eva-widget-summary) shows the weather now, the events that happen now with how long until each ends, and the events of the next hours with how long until each starts. It uses Google Calendar when it is on, and sends your location to Open-Meteo, rounded to about one kilometre. [**Calendar**](https://github.com/guplem/eva-widget-calendar) shows your Google Calendar for the next days, with the forecast of each day. It needs Google Calendar on in [Set up Google](#set-up-google). It sends your location to Open-Meteo, rounded to about one kilometre. [**Cases**](https://github.com/guplem/eva-widget-cases) shows your open cases from **Life > Cases**, the most urgent first, with the next step and its date. [**Habits**](https://github.com/guplem/eva-widget-habits) tracks your habits in a vault folder: mark a habit for today on the card, and see its history, streaks and strength in full screen. [**Weather**](https://github.com/guplem/eva-widget-weather) shows the forecast for your last location. It sends that location to Open-Meteo, rounded to about one kilometre. With no location yet, it says how to share one.
  - **Turn on** asks for the widget's inputs, such as a vault folder, and shows what it may do: the places it reads or writes, your location, the web hosts it calls and what it may ask Eva to do, each with its reason. Approve all of it, or press **Cancel** to leave it off.
  - A widget that changes your Google Calendar says so. It also says that it can send invitations to other people. It sends an invitation only when you choose that in the widget. Its writes need Calendar at **Read and change** in [Set up Google](#set-up-google). After a change of that level, log in to Google again. Until then, the widget says that it cannot write.
  - A widget can ask Eva to write a text in the message box of the home page, or to open a page of Eva, such as a case. It asks only right after you tap it. Eva never sends the text: the box shows where the text comes from, such as "From Cases", and you send it.
  - A folder input can have a default folder, such as `Life/Habits` for Habits. Beside **Pick a folder**, press **Use the default folder**, or **Create the default folder** when it does not exist yet. Hold or hover the button to see the path; the path also shows under it.
  - A new default never moves your data. Habits offered `Life/Health/Habits` before `Life/Habits`: if you picked it, the widget keeps it. To use `Life/Habits`, move the habit files there, then **Remove** the widget and **Turn on** it again with **Use the default folder**.
  - A widget reaches only what you approved on this computer. A change of the widget, or of `.eva/widgets.json` by an agent, gives it nothing until you approve it again.
  - The list, the layout and the inputs live in `.eva/widgets.json` in the vault, and the state of each widget in `.eva/widget-state/`. The approvals and a read-only copy of each widget stay on this computer. So another computer shows the same widgets, each with **Approve to show this widget**, until you approve it there.
  - **Settings**, on a widget that is on, opens the same form with your values, such as the events that Calendar hides. **Save** keeps the installed version and its state.
  - **Turn off** hides a widget and keeps its approval. **Remove** drops its approval, its copy and the small state that it keeps of its own, such as the calendars that you hid. Your data in the vault stays.
  - **Widget layout**, below the list, chooses where each widget shows and its size. The tiles button next to the bell of the home page opens it too.
    - Pick the **Computer** or the **Phone** tab. Each has its own layout. A window narrower than 761 px uses the phone layout, and so does a home page narrower than 680 px. A phone with no layout of its own follows the computer's order, with no gaps.
    - The preview shows the home page at a small scale, with one box for each widget that is on. Each box shows the name of the widget and its size in columns × rows, such as 2 × 1.
    - Press **Edit** to change the layout. The free cells show as dashed outlines, with one spare row at the bottom.
    - Drag a box to move it. It snaps to the cells. A place that another box takes does nothing, but a box dropped exactly on a box of the same size swaps places with it.
    - Drag the corner handle at the bottom right of a box to change its width and its height, in whole cells. The other boxes and the edge of the grid stop it. A widget that waits for approval stays 1 × 1 and has no handle.
    - With the keyboard, press Tab to go to a box. The arrow keys move it one cell, past the boxes in the way. Shift and the arrow keys change its size by one cell. Press Escape during a drag to put the box back.
    - On the **Computer** tab, the header slot shows above the grid, beside a stand-in for the greeting. Drag a box into it to put that widget beside the greeting, or press Arrow Up on a box of the top row. Drag the box of the slot to a cell of the grid, or press Arrow Down, to take it back. One widget at most sits there: the widget that was there goes back to the grid. The **Phone** tab shows the widget of the slot as the first row.
    - A widget made for the slot, with the size Header, goes there by itself when the slot is free. When you take it out, it stays out.
    - An empty place stays empty: the home page keeps the gap. A widget that you turn on later goes after the others.
    - **Reset to default** gives back the order of the list, with no gaps, and the size of each widget. On the **Computer** tab, it also gives the header slot back to its default.
    - Press **Done** to keep the changes of both tabs. Eva then writes the layout into the vault once. **Cancel** drops them. When you leave with changes that are not saved, Eva asks first.
    - Eva tells each widget the nearest of its five sizes for the shape that you give it. [docs/widgets.md](../widgets.md#sizes) lists them.
    - With no saved layout, each widget fills the first place where it fits, in the order of the list. On a phone, an Extra large widget then shows after the smaller ones, and a Small widget alone in its row takes the whole row. A widget that you placed keeps the shape that you gave it.
  - Each folder where a widget keeps data gets a `DATA_FORMAT.md`. Eva writes the whole file: it lists the files, the fields and the widget of each field. Do not edit it. Write your notes in the `AGENTS.md` or the `README.md` of the folder.
  - **Turn on** also shows the line that the widget adds to Eva's prompt. Each new chat with Eva gets it with your real folder. A project chat does not. So when you say "today I trained", Eva saves it where the training widget reads it.
  - Two widgets can share a folder. When one names a field with another type than the other, Eva warns you. Then turn the second widget on with read access only, or pick another folder.
  - After each answer, Eva checks the data files that it changed. A file that does not fit a widget goes back to the agent to fix. When the fix fails, the chat says which file and which field.
  - A widget is code from its author. Turn on only a widget whose author you trust.
  - Eva keeps each widget up to date. A new version that asks for nothing new installs by itself. A new version that asks for more waits: the old version keeps running, and Eva sends you a notice with what is new. In the list, press **Review the update** to approve it, or **Keep this version**.
  - Eva checks your own widgets every 30 minutes, and every other widget once a day. Change it in **Widget updates**, or press **Check for updates** to check now.
  - On a widget project, **Preview** on a clone shows the widget as the clone holds it, with no push. **Example data** shows its mock files. **My data** shows your vault, and asks first for anything that the installed widget does not have.
- **PDFs.** Install [typst](https://github.com/typst/typst/releases). Eva then writes a PDF in `.eva/scratch/` and sends it.
- **Voice notes.** Open **Settings > Updates**. In the **voice notes** row of **Versions**, press **Install**. Eva downloads ffmpeg, whisper.cpp and the `ggml-base.bin` model, which reads Spanish and English. Then press **Restart Eva**. The microphone in a chat also leads to this button. A voice note that you send in Telegram works too: Eva turns it into text on her computer. The audio never leaves the computer. In the web chat, a bar shows how far Eva is and about how long the note still takes. Eva learns the speed of her computer from each note, so a short first note with a model shows no time.
  To change the model, open the **Voice model** card in **Settings > Updates**. It shows the size and the speed of each model. `base` (148 MB) is the fastest, but makes many errors outside English. `small` (190 MB) is about 2 times slower, and much more accurate. It is the best choice for a computer with no GPU. `large-v3-turbo` (574 MB) is the most accurate, but about 9 times slower on a computer with no GPU. Use it with a GPU or Apple Silicon.
  Press **Download and use** on a model, or **Use** on a model that is already here. Eva downloads the model, shows the progress, and checks it. The next voice note uses it, with no restart. **Delete** removes a model that voice notes do not use. Each Eva keeps her models in the `voice` folder of her home folder. The card changes the model of the computer that shows the page. Telegram voice notes use the model of the hub.
  On Linux, whisper.cpp also needs the OpenMP library. The one-command install adds it. If a voice note says that whisper-cli lacks `libgomp.so.1`, run `sudo apt-get update && sudo apt-get install libgomp1` on Ubuntu.
  To install them by hand, install [ffmpeg](https://ffmpeg.org/download.html) and [whisper.cpp](https://github.com/ggml-org/whisper.cpp). Then download a model and put it at `voice/ggml-base.bin` in Eva's home folder.
- **Read aloud on Eva's computer.** Open the **Read aloud** card in **Settings > Personalize**, and press **Pre-computed audio** in **Voice**. Press **Install Piper**, or **Install** in the **piper** row of **Versions** in **Settings > Updates**. Piper is the program that reads aloud. It takes about 25 MB. Then open the section of each language under **Voices**, and press **Download and use** on a voice. Each voice takes 28 to 114 MB. Each row says whether the voice is a woman's or a man's voice. A section with no voice shows **No voice**. If you download none, Eva downloads the first voice of a language the first time she reads it. **Play** reads a short sample with a voice that is on the computer, and **Delete** removes a voice that is not in use. The audio never leaves the computer, and every device hears the same voice.
  - Each part of an answer reads with the chosen voice of its language, else with the first voice of that language on the computer. A part in a language with no voice there reads with the voice of the browser, and starts the download of the first voice of that language. The first voice is a woman's voice, except in Portuguese.
  - The highlight moves by an estimate, as Piper tells no word.
  - Piper has builds for Linux (x64 and arm64) and Windows (x64). On another computer, read aloud uses the voice of the browser.
  - Each Eva keeps her voices in the `speech` folder of her home folder.
- **Routes and places.** Ask for a route or a place, and Eva answers with a Google Maps link. On a phone, it opens the Maps app with live traffic. It needs no Google key and no login. The link holds only the places that you name, and Google sees them when you open it.
- **Google (Calendar, Drive, Contacts, Tasks).** See [Set up Google](#set-up-google).

### Set up Google

Eva reaches your Google account through your own OAuth client: an id and a secret that let her ask Google for access. Steps 1 to 3 happen in Google Cloud, so you can do them before Eva runs. The Google part of **Settings** shows the same steps.

1. **Turn on the Google APIs.** [Make a project](https://console.cloud.google.com/projectcreate) with a name of 4 to 30 characters, for example `eva-assistant`. These APIs cost nothing, even when Google asks for a billing account. With that project selected, open each API and press **Enable**: [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com), [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com), [People API (Contacts)](https://console.cloud.google.com/apis/library/people.googleapis.com), [Google Tasks API](https://console.cloud.google.com/apis/library/tasks.googleapis.com).
2. **Set up the consent screen** (the page where Google asks you for permission). Open [Branding](https://console.cloud.google.com/auth/branding), press **Get started**, and pick **External**. Google needs two links before it publishes the app. In Branding, set **Application home page** to `https://github.com/guplem/eva`, **Application privacy policy link** to `https://github.com/guplem/eva/blob/main/PRIVACY.md`, and add `github.com` under **Authorised domains**. Press **Save**. Then open [Audience](https://console.cloud.google.com/auth/audience), and press **Publish app**, so that the status is **In production**. In **Testing**, your login ends after 7 days.
3. **Make an OAuth client.** [Make a client](https://console.cloud.google.com/auth/clients/create) of type **Desktop app**. Keep its client id and client secret in your password manager. A person that you trust, such as your partner, can use the same client.
4. **Log in to Google.** The Google tools run with [uv](https://docs.astral.sh/uv/), which `eva setup` installs. In **Settings**, paste the client id and secret, and press **Start the Google login**. On Google's page, press **Advanced** and go to the app, because Google did not verify it. Press **Allow**. Your browser then shows an error page, such as "This site can't be reached". This is correct. Copy the whole address from the address bar into Settings, and press **Finish**.
5. **Test it.** Press **Test Google**. It reads each service, or names the step to fix. Then press **Restart Eva**, so that chats use Google. To end the login, press **Log out** on the Google card. The OAuth client stays, so a new login needs no new setup.

`eva doctor` shows whether the login still works. Eva starts with read-only access. To let her change things, such as add events, press **Log in again** on the Google card. Then pick a step in **Google access**: "Keep my lists", "Change and draft" or "Everything". Pick "Custom" to set the level of each service. Then log in to Google again. For a sent mail, a shared file and an invitation, she follows your levels in **Settings > AI engines > Actions that reach other people**. The Google tools work with Claude Code and with pi.

To add a service, such as Gmail, press **Log in again** on the Google card. In step 1, tick the service. Then turn on its API, such as the [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com), in the same project. Your OAuth client stays the same. Pick its level in **Google access**, and log in to Google again. To let Eva send mail, pick "Read, sort, write drafts and send" or a higher level.
