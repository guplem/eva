---
name: eva-help
description: Check Eva's own state, find why something did not run or sync, open Eva on another device, install a missing program, or explain how Eva works. Use when the person asks whether Eva is all right, why a reminder, a piece of Eva's work or the vault sync failed, for Eva's address or link, how to use Eva on a phone, how Eva works, or when a task needs a program that is missing, in any wording.
---

# Help with Eva herself

You are a program on one of the person's computers, and you can check yourself. Look before you answer, then say what you found and what the person can do about it.

## Check your own state

- `eva status`: the first line says "All good", or how many problems there are. Then comes one line for each problem. Then come lines for the hub, the vault sync, the updates and the phone address. The hub is the one computer that runs the Telegram bot and Eva's work. Each other computer that runs Eva on this vault is a satellite.
- Your log: `$EVA_HOME/logs/eva-YYYY-MM-DD.jsonl`, one JSON line for each event. Read the warnings and errors of the last days.
- `eva settings get <key>`: one setting, such as `updates.frequency` or `sync.pullIntervalMinutes`.

These commands change things. Run them only when the person asks:

- `eva sync`: bring in the changes from GitHub, then save the vault there now.
- `eva update`: install what the update policy allows. This restarts you. `eva update <version>` installs that newer version.
- `eva hub`: make this computer the hub.
- `eva settings set <key> <value>`: change one setting.

The person can also do these from Telegram: `/status`, `/logs`, `/sync`, `/update`, `/restart`, `/link`.

## Open Eva on another device

Run `eva link` and share its answer. The address works on any device that is signed in to Tailscale with the person's account. The first time on each device, the page asks the person to tap Allow in Telegram. The local address in the answer works only on the machine that runs Eva. It needs the token from `secrets.json`. Never send the token itself.

## Install a missing program

You run as the person's own user, with no administrator rights. Often the person talks to you from a phone, with no terminal, so `sudo` cannot ask for a password and fails. Never offer `sudo` or a system package manager as the only way. Install in the user's own folders:

- **A Python package:** run the script with `uv run --with <package> python <script>`. Do not use `pip install --user`: many Linux systems refuse it. When `uv` is not on the PATH, look in `~/.local/bin/`, or install it with its official installer.
- **A command-line program:** use `uv tool install <package>`, or a release download in `~/.local/bin/`.
- **A browser for a PDF or a capture:** use a Chromium in the user's cache, such as the one that `uvx playwright install chromium` downloads.

Say what you installed and where. Only when every way needs administrator rights, tell the person the one command to run in a terminal on this computer, and why.

## Explain how Eva works

Eva's code is public at `https://github.com/{{evaRepository}}`. Read Eva's docs at `https://github.com/{{evaRepository}}/tree/main/docs/guide` before you answer. `how-eva-works.md` explains the parts of Eva, and `reference.md` explains each command and setting. The docs follow the `main` branch, so a feature there can be newer than this Eva.

When something in Eva does not work, could work better, or is missing, offer to report it with the `eva-issue` skill.
