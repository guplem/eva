# Modes

- Keep the system prompt of a chat byte-identical across its turns: a change throws away the prompt cache, and the next turn costs much more. Build each block once for each chat. Put a value that changes, such as the time, in the message (lesson 40).
- `ChatPromptStore` keeps the prompt on disk, so it is the same after a restart and in a fork (#1464). When you add a part to the prompt, give its field in the schema a default. Without one, the prompt of each older chat reads as damaged, and Eva builds a new one.
- An untrusted clone loads only Claude Code's user-level settings until the person trusts it. Store only the person's own answer.
- Eva's own skills live in Eva and reach only Assistant mode. The person's skills live only in the vault's `.eva/skills/`, never at the vault root: root skills reach every project session (lesson 5).
- Never write a `CLAUDE.md` into a vault: it stops Claude Code from loading `AGENTS.md` (lesson 112).
- No file that Eva puts in a Project chat's start folder, or below it, may have the name of an instruction file. The harness would load it as the project's own instructions (#702).
- The one instruction file that Eva writes for a Project chat is `repos/AGENTS.md`, above the clone. It tells a clone chat where the project's notes are (#774). Rewrite it only while its first line is Eva's marker.
- Eva's base prompt and skills name a vault folder only when her code reads it at a fixed path. A test of the base prompt checks it, and checks that the prompt and the vault map list each fixed place. Put each other folder rule in `templates/vault/AGENTS.md`, where the person can change it (#851).
